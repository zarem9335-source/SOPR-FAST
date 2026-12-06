package main

import (
	"crypto/aes"
	"crypto/cipher"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/netip"
	"os/exec"
	"strings"
	"sync"
	"time"

	"golang.org/x/crypto/hkdf"
	"golang.zx2c4.com/wireguard/conn"
	"golang.zx2c4.com/wireguard/device"
	"golang.zx2c4.com/wireguard/tun"
)

const WinTUNAdapterName = "SOPR-FAST-TUN"

type EncryptedEnvelope struct {
	SaltB64       string `json:"salt_b64"`
	CiphertextB64 string `json:"ciphertext_b64"`
	Signature     string `json:"signature"`
	TTLSeconds    int    `json:"ttl_seconds"`
}

type EphemeralTunnelConfig struct {
	NodeID              int    `json:"node_id"`
	NodeName            string `json:"node_name"`
	Endpoint            string `json:"endpoint"`
	PublicKey           string `json:"public_key"`
	PrivateKey          string `json:"private_key"`
	PresharedKey        string `json:"preshared_key"`
	ClientAddress       string `json:"client_address"`
	DNS                 string `json:"dns"`
	AllowedIPs          string `json:"allowed_ips"`
	MTU                 int    `json:"mtu"`
	PersistentKeepalive int    `json:"persistent_keepalive"`
	IssuedAt            int64  `json:"issued_at"`
	ExpiresAt           int64  `json:"expires_at"`
}

type TunnelManager struct {
	mu           sync.Mutex
	active       bool
	activeNodeID int
	tunDev       tun.Device
	wgDevice     *device.Device
	splitManager *SplitTunnelController
	connectedAt  time.Time
}

func NewTunnelManager() *TunnelManager {
	return &TunnelManager{
		splitManager: NewSplitTunnelController(),
	}
}

func GenerateClientNonce() (string, error) {
	buf := make([]byte, 16)
	if _, err := rand.Read(buf); err != nil {
		return "", err
	}
	return hex.EncodeToString(buf), nil
}

// zeroBytes overwrites sensitive key material in RAM immediately after use.
func zeroBytes(b []byte) {
	for i := range b {
		b[i] = 0
	}
}

func base64ToHexKey(b64Key string) (string, error) {
	raw, err := base64.StdEncoding.DecodeString(strings.TrimSpace(b64Key))
	if err != nil {
		return "", err
	}
	defer zeroBytes(raw)
	if len(raw) != 32 {
		return "", errors.New("invalid WireGuard 32-byte key length")
	}
	return hex.EncodeToString(raw), nil
}

// DecryptEnvelopeInMemory derives the HKDF-SHA256 key in RAM and decrypts the AES-256-GCM payload.
// No files are ever written to disk.
func DecryptEnvelopeInMemory(env EncryptedEnvelope, licenseKey, hwid, clientNonce string) (*EphemeralTunnelConfig, error) {
	salt, err := base64.StdEncoding.DecodeString(env.SaltB64)
	if err != nil {
		return nil, fmt.Errorf("invalid salt: %w", err)
	}
	ciphertext, err := base64.StdEncoding.DecodeString(env.CiphertextB64)
	if err != nil {
		return nil, fmt.Errorf("invalid ciphertext: %w", err)
	}

	ikm := []byte(strings.ToUpper(strings.TrimSpace(licenseKey)) + ":" + strings.ToLower(strings.TrimSpace(hwid)) + ":" + strings.TrimSpace(clientNonce))
	defer zeroBytes(ikm)

	hkdfReader := hkdf.New(sha256.New, ikm, salt, []byte("SOPR-FAST-EPHEMERAL-WG-V1"))
	aesKey := make([]byte, 32)
	defer zeroBytes(aesKey)
	if _, err := io.ReadFull(hkdfReader, aesKey); err != nil {
		return nil, err
	}

	block, err := aes.NewCipher(aesKey)
	if err != nil {
		return nil, err
	}
	aesgcm, err := cipher.NewGCM(block)
	if err != nil {
		return nil, err
	}

	aad := []byte(strings.ToUpper(strings.TrimSpace(licenseKey)) + "|" + strings.ToLower(strings.TrimSpace(hwid)))
	plaintext, err := aesgcm.Open(nil, salt, ciphertext, aad)
	if err != nil {
		return nil, errors.New("failed to authenticate/decrypt ephemeral tunnel payload")
	}
	defer zeroBytes(plaintext)

	var cfg EphemeralTunnelConfig
	if err := json.Unmarshal(plaintext, &cfg); err != nil {
		return nil, err
	}

	if time.Now().Unix() > cfg.ExpiresAt+15 {
		return nil, errors.New("ephemeral tunnel token expired")
	}
	return &cfg, nil
}

// StartTunnel creates the WinTUN virtual interface, applies the WireGuard UAPI configuration strictly in RAM,
// and configures process-based split tunneling or full-tunnel routing.
func (tm *TunnelManager) StartTunnel(cfg *EphemeralTunnelConfig, targetExes []string, fullTunnel bool) error {
	tm.mu.Lock()
	defer tm.mu.Unlock()

	if tm.active {
		tm.stopTunnelLocked()
	}

	privHex, err := base64ToHexKey(cfg.PrivateKey)
	if err != nil {
		return fmt.Errorf("private key decode error: %w", err)
	}
	pubHex, err := base64ToHexKey(cfg.PublicKey)
	if err != nil {
		return fmt.Errorf("public key decode error: %w", err)
	}

	mtu := cfg.MTU
	if mtu < 1280 || mtu > 1420 {
		mtu = 1380
	}

	tunDevice, err := tun.CreateTUN(WinTUNAdapterName, mtu)
	if err != nil {
		return fmt.Errorf("WinTUN adapter creation failed (ensure Administrator privileges & wintun.dll): %w", err)
	}

	logger := device.NewLogger(device.LogLevelError, "[SOPR-WG] ")
	wgDev := device.NewDevice(tunDevice, conn.NewDefaultBind(), logger)

	keepalive := cfg.PersistentKeepalive
	if keepalive <= 0 {
		keepalive = 20
	}

	var uapiBuilder strings.Builder
	uapiBuilder.WriteString(fmt.Sprintf("private_key=%s\n", privHex))
	uapiBuilder.WriteString("replace_peers=true\n")
	uapiBuilder.WriteString(fmt.Sprintf("public_key=%s\n", pubHex))
	if cfg.PresharedKey != "" {
		if pskHex, pskErr := base64ToHexKey(cfg.PresharedKey); pskErr == nil {
			uapiBuilder.WriteString(fmt.Sprintf("preshared_key=%s\n", pskHex))
		}
	}
	uapiBuilder.WriteString(fmt.Sprintf("endpoint=%s\n", cfg.Endpoint))
	uapiBuilder.WriteString(fmt.Sprintf("persistent_keepalive_interval=%d\n", keepalive))
	uapiBuilder.WriteString("allowed_ip=0.0.0.0/0\n")

	if err := wgDev.IpcSet(uapiBuilder.String()); err != nil {
		wgDev.Close()
		return fmt.Errorf("WireGuard in-memory IPC configuration failed: %w", err)
	}

	if err := wgDev.Up(); err != nil {
		wgDev.Close()
		return fmt.Errorf("failed to bring WireGuard interface up: %w", err)
	}

	// Assign IP address to WinTUN interface via netsh
	prefix, err := netip.ParsePrefix(cfg.ClientAddress)
	if err != nil {
		prefix = netip.MustParsePrefix("10.66.66.2/32")
	}
	ipStr := prefix.Addr().String()
	_ = exec.Command("netsh", "interface", "ip", "set", "address",
		fmt.Sprintf("name=%s", WinTUNAdapterName), "static", ipStr, "255.255.255.255").Run()

	// Configure Split Tunneling vs Full Tunnel
	if err := tm.splitManager.ApplyRouting(WinTUNAdapterName, ipStr, cfg.Endpoint, targetExes, fullTunnel); err != nil {
		wgDev.Close()
		return fmt.Errorf("routing setup failed: %w", err)
	}

	// Wipe sensitive keys from struct memory
	cfg.PrivateKey = ""
	cfg.PresharedKey = ""

	tm.tunDev = tunDevice
	tm.wgDevice = wgDev
	tm.active = true
	tm.activeNodeID = cfg.NodeID
	tm.connectedAt = time.Now()
	return nil
}

func (tm *TunnelManager) StopTunnel() {
	tm.mu.Lock()
	defer tm.mu.Unlock()
	tm.stopTunnelLocked()
}

func (tm *TunnelManager) stopTunnelLocked() {
	tm.splitManager.CleanupRouting(WinTUNAdapterName)
	if tm.wgDevice != nil {
		tm.wgDevice.Close()
		tm.wgDevice = nil
	}
	if tm.tunDev != nil {
		_ = tm.tunDev.Close()
		tm.tunDev = nil
	}
	tm.active = false
	tm.activeNodeID = 0
}

func (tm *TunnelManager) Status() map[string]interface{} {
	tm.mu.Lock()
	defer tm.mu.Unlock()
	uptime := 0
	if tm.active {
		uptime = int(time.Since(tm.connectedAt).Seconds())
	}
	return map[string]interface{}{
		"active":         tm.active,
		"active_node_id": tm.activeNodeID,
		"uptime_seconds": uptime,
		"adapter_name":   WinTUNAdapterName,
	}
}

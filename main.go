package main

import (
	"bufio"
	"encoding/json"
	"fmt"
	"log"
	"net"
	"os"
	"os/signal"
	"syscall"

	"github.com/Microsoft/go-winio"
)

const PipePath = `\.\pipe\SoprFastCore`

type IPCRequest struct {
	ID      string          `json:"id"`
	Command string          `json:"command"`
	Payload json.RawMessage `json:"payload"`
}

type IPCResponse struct {
	ID      string      `json:"id"`
	Success bool        `json:"success"`
	Error   string      `json:"error,omitempty"`
	Data    interface{} `json:"data,omitempty"`
}

type ConnectPayload struct {
	Envelope    EncryptedEnvelope `json:"envelope"`
	LicenseKey  string            `json:"license_key"`
	HWID        string            `json:"hwid"`
	ClientNonce string            `json:"client_nonce"`
	TargetExes  []string          `json:"target_exes"`
	FullTunnel  bool              `json:"full_tunnel"`
}

type ProbePayload struct {
	Hosts []string `json:"hosts"`
}

type ScanPayload struct {
	Executables []string `json:"executables"`
}

func main() {
	log.Println("[SOPR-CORE] Starting SOPR FAST Privileged Networking Engine...")

	tm := NewTunnelManager()
	defer tm.StopTunnel()

	// Graceful teardown on OS shutdown / Ctrl+C / crash signals
	sigChan := make(chan os.Signal, 1)
	signal.Notify(sigChan, os.Interrupt, syscall.SIGTERM)
	go func() {
		<-sigChan
		log.Println("[SOPR-CORE] Shutdown signal received, tearing down WinTUN interface...")
		tm.StopTunnel()
		os.Exit(0)
	}()

	cfg := &winio.PipeConfig{
		SecurityDescriptor: "D:P(A;;GA;;;BA)(A;;GA;;;SY)(A;;GA;;;IU)",
		MessageMode:        false,
		InputBufferSize:    65536,
		OutputBufferSize:   65536,
	}

	listener, err := winio.ListenPipe(PipePath, cfg)
	if err != nil {
		log.Fatalf("[SOPR-CORE] Failed to bind Named Pipe %s: %v", PipePath, err)
	}
	defer listener.Close()
	log.Printf("[SOPR-CORE] Listening securely on %s", PipePath)

	for {
		conn, err := listener.Accept()
		if err != nil {
			continue
		}
		go handleClientConnection(conn, tm)
	}
}

func handleClientConnection(conn net.Conn, tm *TunnelManager) {
	defer conn.Close()
	scanner := bufio.NewScanner(conn)
	scanner.Buffer(make([]byte, 1024*1024), 1024*1024)
	encoder := json.NewEncoder(conn)

	for scanner.Scan() {
		var req IPCRequest
		if err := json.Unmarshal(scanner.Bytes(), &req); err != nil {
			_ = encoder.Encode(IPCResponse{Success: false, Error: "Malformed IPC JSON"})
			continue
		}

		resp := dispatchCommand(req, tm)
		resp.ID = req.ID
		_ = encoder.Encode(resp)
	}
}

func dispatchCommand(req IPCRequest, tm *TunnelManager) IPCResponse {
	switch req.Command {
	case "GET_HWID":
		return IPCResponse{Success: true, Data: map[string]string{"hwid": ComputeHardwareID()}}

	case "GEN_NONCE":
		nonce, err := GenerateClientNonce()
		if err != nil {
			return IPCResponse{Success: false, Error: err.Error()}
		}
		return IPCResponse{Success: true, Data: map[string]string{"nonce": nonce}}

	case "CONNECT_TUNNEL":
		var p ConnectPayload
		if err := json.Unmarshal(req.Payload, &p); err != nil {
			return IPCResponse{Success: false, Error: err.Error()}
		}
		cfg, err := DecryptEnvelopeInMemory(p.Envelope, p.LicenseKey, p.HWID, p.ClientNonce)
		if err != nil {
			return IPCResponse{Success: false, Error: fmt.Sprintf("Zero-Leak decryption failed: %v", err)}
		}
		if err := tm.StartTunnel(cfg, p.TargetExes, p.FullTunnel); err != nil {
			return IPCResponse{Success: false, Error: err.Error()}
		}
		return IPCResponse{Success: true, Data: tm.Status()}

	case "DISCONNECT_TUNNEL":
		tm.StopTunnel()
		return IPCResponse{Success: true, Data: tm.Status()}

	case "TUNNEL_STATUS":
		return IPCResponse{Success: true, Data: tm.Status()}

	case "PROBE_NODES":
		var p ProbePayload
		if err := json.Unmarshal(req.Payload, &p); err != nil {
			return IPCResponse{Success: false, Error: err.Error()}
		}
		results := make(map[string]ProbeResult)
		for _, host := range p.Hosts {
			results[host] = ProbeNodeLatency(host)
		}
		return IPCResponse{Success: true, Data: results}

	case "SCAN_GAMES":
		var p ScanPayload
		if err := json.Unmarshal(req.Payload, &p); err != nil {
			return IPCResponse{Success: false, Error: err.Error()}
		}
		found := ScanInstalledGames(p.Executables)
		return IPCResponse{Success: true, Data: map[string][]string{"found": found}}

	case "RESET_NETWORK":
		if err := ResetWindowsNetworkStack(); err != nil {
			return IPCResponse{Success: false, Error: err.Error()}
		}
		return IPCResponse{Success: true, Data: map[string]bool{"reset": true}}

	default:
		return IPCResponse{Success: false, Error: "Unknown IPC command: " + req.Command}
	}
}

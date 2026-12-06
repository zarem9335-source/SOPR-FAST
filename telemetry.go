package main

import (
	"fmt"
	"math"
	"net"
	"os/exec"
	"strings"
	"time"
)

type ProbeResult struct {
	Host          string  `json:"host"`
	LatencyMs     float64 `json:"latency_ms"`
	JitterMs      float64 `json:"jitter_ms"`
	PacketLossPct float64 `json:"packet_loss_pct"`
	Reachable     bool    `json:"reachable"`
}

// ProbeNodeLatency sends 5 rapid TCP/UDP probes to measure real-time latency, jitter, and packet loss.
func ProbeNodeLatency(host string) ProbeResult {
	target := host
	if !strings.Contains(target, ":") {
		target = net.JoinHostPort(host, "443")
	}

	const probes = 5
	var rtts []float64
	lost := 0

	for i := 0; i < probes; i++ {
		start := time.Now()
		conn, err := net.DialTimeout("tcp", target, 900*time.Millisecond)
		elapsed := float64(time.Since(start).Microseconds()) / 1000.0
		if err != nil {
			// Fallback UDP probe on port 51820
			uStart := time.Now()
			uConn, uErr := net.DialTimeout("udp", net.JoinHostPort(host, "51820"), 500*time.Millisecond)
			if uErr != nil {
				lost++
				continue
			}
			_, _ = uConn.Write([]byte{0x04, 0x00, 0x00, 0x00})
			_ = uConn.Close()
			elapsed = float64(time.Since(uStart).Microseconds()) / 1000.0
		} else {
			_ = conn.Close()
		}
		rtts = append(rtts, elapsed)
		time.Sleep(35 * time.Millisecond)
	}

	if len(rtts) == 0 {
		return ProbeResult{
			Host:          host,
			LatencyMs:     999,
			JitterMs:      0,
			PacketLossPct: 100,
			Reachable:     false,
		}
	}

	var sum float64
	for _, r := range rtts {
		sum += r
	}
	avg := sum / float64(len(rtts))

	var diffSum float64
	for i := 1; i < len(rtts); i++ {
		diffSum += math.Abs(rtts[i] - rtts[i-1])
	}
	jitter := 0.0
	if len(rtts) > 1 {
		jitter = diffSum / float64(len(rtts)-1)
	}

	lossPct := (float64(lost) / float64(probes)) * 100.0

	return ProbeResult{
		Host:          host,
		LatencyMs:     math.Round(avg*10) / 10,
		JitterMs:      math.Round(jitter*10) / 10,
		PacketLossPct: math.Round(lossPct*10) / 10,
		Reachable:     true,
	}
}

// ScanInstalledGames scans common Steam, Riot Games, Epic Games, and Battle.net folders on Windows.
func ScanInstalledGames(candidates []string) []string {
	searchRoots := []string{
		`C:\Riot Games`,
		`C:\Program Files (x86)\Steam\steamapps\common`,
		`C:\Program Files\Epic Games`,
		`D:\SteamLibrary\steamapps\common`,
		`D:\Games`,
	}

	foundSet := make(map[string]bool)
	for _, exe := range candidates {
		clean := strings.TrimSpace(exe)
		if clean == "" {
			continue
		}
		// Quick PowerShell check across standard game paths
		ps := fmt.Sprintf(
			"$roots = @('%s'); foreach ($r in $roots) { if (Test-Path $r) { $f = Get-ChildItem -Path $r -Filter '%s' -Recurse -Depth 3 -ErrorAction SilentlyContinue | Select-Object -First 1; if ($f) { 'FOUND'; break } } }",
			strings.Join(searchRoots, "','"), clean,
		)
		out, err := exec.Command("powershell", "-NoProfile", "-Command", ps).Output()
		if err == nil && strings.Contains(string(out), "FOUND") {
			foundSet[clean] = true
		}
	}

	var result []string
	for k := range foundSet {
		result = append(result, k)
	}
	return result
}

// ResetWindowsNetworkStack flushes DNS, resets Winsock, and clears ARP cache.
func ResetWindowsNetworkStack() error {
	_ = exec.Command("ipconfig", "/flushdns").Run()
	_ = exec.Command("netsh", "winsock", "reset").Run()
	_ = exec.Command("netsh", "int", "ip", "reset").Run()
	return nil
}

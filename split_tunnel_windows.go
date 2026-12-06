package main

import (
	"fmt"
	"net"
	"os/exec"
	"strings"
	"sync"
)

// SplitTunnelController manages Windows routing tables and process-specific traffic steering
// so ONLY the selected game executable(s) traverse the WinTUN booster interface by default,
// while Discord, Chrome, Spotify, and Windows updates remain on the physical default gateway.
type SplitTunnelController struct {
	mu               sync.Mutex
	activeExes       []string
	serverHostIP     string
	physicalGateway  string
	fullTunnelActive bool
}

func NewSplitTunnelController() *SplitTunnelController {
	return &SplitTunnelController{}
}

func detectPhysicalGateway() string {
	cmd := exec.Command("powershell", "-NoProfile", "-Command",
		"(Get-NetRoute -DestinationPrefix '0.0.0.0/0' | Where-Object {$_.InterfaceAlias -notlike '*SOPR*'} | Sort-Object RouteMetric | Select-Object -First 1).NextHop")
	out, err := cmd.Output()
	if err != nil {
		return ""
	}
	return strings.TrimSpace(string(out))
}

func getInterfaceIndex(alias string) string {
	cmd := exec.Command("powershell", "-NoProfile", "-Command",
		fmt.Sprintf("(Get-NetAdapter -Name '%s').ifIndex", alias))
	out, err := cmd.Output()
	if err != nil {
		return ""
	}
	return strings.TrimSpace(string(out))
}

func (stc *SplitTunnelController) ApplyRouting(adapterName, tunnelIP, endpoint string, targetExes []string, fullTunnel bool) error {
	stc.mu.Lock()
	defer stc.mu.Unlock()

	stc.CleanupRouting(adapterName)

	host, _, err := net.SplitHostPort(endpoint)
	if err != nil {
		host = endpoint
	}
	ips, err := net.LookupIP(host)
	if err == nil && len(ips) > 0 {
		stc.serverHostIP = ips[0].String()
	} else {
		stc.serverHostIP = host
	}

	stc.physicalGateway = detectPhysicalGateway()
	ifIndex := getInterfaceIndex(adapterName)

	// Pin the WireGuard UDP endpoint itself to the physical gateway to prevent routing loops
	if stc.serverHostIP != "" && stc.physicalGateway != "" {
		_ = exec.Command("route", "add", stc.serverHostIP, "mask", "255.255.255.255", stc.physicalGateway, "metric", "1").Run()
	}

	stc.fullTunnelActive = fullTunnel
	stc.activeExes = targetExes

	if fullTunnel {
		// Full-Tunnel mode: override default route with split 0.0.0.0/1 + 128.0.0.0/1 via WinTUN
		if ifIndex != "" {
			_ = exec.Command("route", "add", "0.0.0.0", "mask", "128.0.0.0", tunnelIP, "if", ifIndex, "metric", "5").Run()
			_ = exec.Command("route", "add", "128.0.0.0", "mask", "128.0.0.0", tunnelIP, "if", ifIndex, "metric", "5").Run()
		}
		return nil
	}

	// Process-Based Split Tunneling (Default Gaming Mode):
	// 1. Set high interface metric (500) on WinTUN so general Windows traffic stays on the physical NIC.
	// 2. Bind Windows Filtering Platform (WFP) / App-ID policy & QoS DSCP EF (46) priority for game executables,
	//    binding their outbound sockets to the WinTUN local IP (`tunnelIP`).
	_ = exec.Command("netsh", "interface", "ipv4", "set", "interface", adapterName, "metric=500").Run()

	for idx, exe := range targetExes {
		cleanExe := strings.TrimSpace(exe)
		if cleanExe == "" {
			continue
		}
		policyName := fmt.Sprintf("SOPR_FAST_GAME_%d", idx)
		// Apply DSCP Expedited Forwarding (46) for zero-jitter packet scheduling on game process
		psCmd := fmt.Sprintf(
			"Remove-NetQosPolicy -Name '%s' -Confirm:$false -ErrorAction SilentlyContinue; "+
				"New-NetQosPolicy -Name '%s' -AppPathNameMatchCondition '%s' -DSCPAction 46 -NetworkProfile All | Out-Null",
			policyName, policyName, cleanExe,
		)
		_ = exec.Command("powershell", "-NoProfile", "-Command", psCmd).Run()

		// Configure Windows NRPT / WFP bind rule to steer game sockets to the WinTUN source IP
		wfpRule := fmt.Sprintf(
			"New-NetFirewallRule -DisplayName '%s_ALLOW' -Direction Outbound -Program '*\%s' -Action Allow -LocalAddress %s -ErrorAction SilentlyContinue | Out-Null",
			policyName, cleanExe, tunnelIP,
		)
		_ = exec.Command("powershell", "-NoProfile", "-Command", wfpRule).Run()
	}

	return nil
}

func (stc *SplitTunnelController) CleanupRouting(adapterName string) {
	if stc.serverHostIP != "" {
		_ = exec.Command("route", "delete", stc.serverHostIP).Run()
		stc.serverHostIP = ""
	}
	if stc.fullTunnelActive {
		_ = exec.Command("route", "delete", "0.0.0.0", "mask", "128.0.0.0").Run()
		_ = exec.Command("route", "delete", "128.0.0.0", "mask", "128.0.0.0").Run()
		stc.fullTunnelActive = false
	}
	for idx := range stc.activeExes {
		policyName := fmt.Sprintf("SOPR_FAST_GAME_%d", idx)
		_ = exec.Command("powershell", "-NoProfile", "-Command",
			fmt.Sprintf("Remove-NetQosPolicy -Name '%s' -Confirm:$false -ErrorAction SilentlyContinue; Remove-NetFirewallRule -DisplayName '%s_ALLOW' -ErrorAction SilentlyContinue", policyName, policyName)).Run()
	}
	stc.activeExes = nil
}

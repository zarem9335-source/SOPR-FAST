package main

import (
	"crypto/sha256"
	"encoding/hex"
	"os/exec"
	"runtime"
	"strings"
)

func runPowerShellQuery(script string) string {
	if runtime.GOOS != "windows" {
		return "NON-WINDOWS-DEV-HOST"
	}
	cmd := exec.Command("powershell", "-NoProfile", "-NonInteractive", "-Command", script)
	out, err := cmd.Output()
	if err != nil {
		return "UNKNOWN"
	}
	return strings.TrimSpace(string(out))
}

// ComputeHardwareID generates a deterministic SHA-256 hardware fingerprint from:
// 1. Motherboard SMBIOS UUID
// 2. CPU ProcessorId
// 3. System Drive SerialNumber
func ComputeHardwareID() string {
	mbUUID := runPowerShellQuery("(Get-CimInstance -ClassName Win32_ComputerSystemProduct).UUID")
	cpuID := runPowerShellQuery("(Get-CimInstance -ClassName Win32_Processor | Select-Object -First 1).ProcessorId")
	diskSerial := runPowerShellQuery("(Get-CimInstance -ClassName Win32_DiskDrive | Where-Object {$_.Index -eq 0}).SerialNumber")

	composite := strings.ToUpper(strings.TrimSpace(mbUUID)) + "|" +
		strings.ToUpper(strings.TrimSpace(cpuID)) + "|" +
		strings.ToUpper(strings.TrimSpace(diskSerial))

	sum := sha256.Sum256([]byte(composite))
	return hex.EncodeToString(sum[:])
}

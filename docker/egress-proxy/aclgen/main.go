// aclgen turns the sandboxes' egress allow-list into what the egress proxy
// (Smokescreen, MIT) starts with: a hostname ACL and its config file.
//
// The list is the files the app writes and serves (egressApply.server.ts,
// /api/notebook/runtime/egress/…): allowed_domains, one host per line, a
// leading dot meaning "and every subdomain"; allowed_ips, one address per
// line. aclgen keeps what they meant under the proxy they were written for:
//
//   - every listed domain allows itself and its subdomains. A domain that is
//     itself a public suffix (github.io, co.uk) is allowed exactly, never as
//     a wildcard: that would allow every site under it, and Smokescreen
//     refuses to load such a rule;
//   - a listed address is reachable on the ports the old proxy allowed (80,
//     443, and 9000 and 19000 for object stores), and its literal is in the
//     ACL, which Smokescreen applies to the host as the request names it;
//   - loopback, link-local (the cloud metadata service among them) and
//     0.0.0.0/8 are refused even when listed;
//   - private ranges: allowed under -private=allow (Compose, where a LAN or
//     Docker object store is the ordinary case), refused unless listed
//     under -private=deny (ECS and EKS).
//
// Usage:
//
//	aclgen -domains allowed_domains -ips allowed_ips -private allow|deny \
//	  -acl acl.yaml -config config.yaml [-deny-message "…"]
//
// The config makes every client, sandboxes all, the ACL's default role
// (allow_missing_role: they present no client certificate), and carries the
// address rules. Problems with single entries are reported on stderr and the
// entry is left out; the rest still loads.
package main

import (
	"bufio"
	"flag"
	"fmt"
	"io"
	"net/netip"
	"os"
	"regexp"
	"sort"
	"strings"

	"golang.org/x/net/publicsuffix"
)

// The ports a listed address may be reached on: the old proxy's Safe_ports.
var addressPorts = []string{"80", "443", "9000", "19000"}

// Refused even when listed: no sandbox has a reason to reach them, and an
// allow rule would otherwise win over every deny (Smokescreen allows first).
var alwaysDenied = mustPrefixes(
	"127.0.0.0/8", "0.0.0.0/8", "169.254.0.0/16", "::1/128", "fe80::/10",
	// The AWS metadata service's IPv6 address, and Alibaba's.
	"fd00:ec2::254/128", "100.100.100.200/32",
)

var privateRanges = []string{"10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16"}

// Refused in pull mode (ECS, EKS) unless an address is listed: the private
// ranges, carrier-grade NAT (EKS secondary ranges use it) and IPv6
// unique-local. Named here rather than left to Smokescreen's own idea of
// "private", so the rule is the one the old proxy enforced and a test reads.
var pullDenied = []string{"10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16", "100.64.0.0/10", "fc00::/7"}

var label = regexp.MustCompile(`^[a-z0-9]([a-z0-9-]*[a-z0-9])?$`)

func mustPrefixes(cidrs ...string) []netip.Prefix {
	out := make([]netip.Prefix, 0, len(cidrs))
	for _, c := range cidrs {
		out = append(out, netip.MustParsePrefix(c))
	}
	return out
}

// lines returns the entries of a list file: trimmed, without blanks and comments.
func lines(r io.Reader) ([]string, error) {
	var out []string
	sc := bufio.NewScanner(r)
	for sc.Scan() {
		l := strings.TrimSpace(sc.Text())
		if l == "" || strings.HasPrefix(l, "#") {
			continue
		}
		out = append(out, l)
	}
	return out, sc.Err()
}

// host normalises one domain entry: lowercase, no leading dot or "*.", a
// plausible hostname of two labels or more. ok is false otherwise.
func host(raw string) (string, bool) {
	h := strings.ToLower(strings.TrimSpace(raw))
	h = strings.TrimPrefix(h, "*.")
	h = strings.TrimLeft(h, ".")
	h = strings.TrimRight(h, ".")
	if h == "" || len(h) > 253 {
		return "", false
	}
	parts := strings.Split(h, ".")
	if len(parts) < 2 {
		return "", false
	}
	for _, p := range parts {
		if len(p) > 63 || !label.MatchString(p) {
			return "", false
		}
	}
	// An all-numeric last label is an address, not a domain.
	if strings.Trim(parts[len(parts)-1], "0123456789") == "" {
		return "", false
	}
	return h, true
}

// isPublicSuffix reports whether h is itself a public suffix (ICANN or private).
func isPublicSuffix(h string) bool {
	suffix, _ := publicsuffix.PublicSuffix(h)
	return suffix == h
}

// Result is what the proxy starts with.
type Result struct {
	Domains        []string // ACL host patterns, sorted
	AllowAddresses []string // ip:port
	DenyAddresses  []string // ip, every port
	AllowRanges    []string
	DenyRanges     []string
	Warnings       []string
}

// Build turns the two lists into the ACL's hosts and the proxy's flags.
func Build(domains, ips []string, private string) Result {
	var res Result
	hosts := map[string]bool{}
	for _, d := range domains {
		h, ok := host(d)
		if !ok {
			res.Warnings = append(res.Warnings, fmt.Sprintf("left out %q: not a hostname", d))
			continue
		}
		hosts[h] = true
		if isPublicSuffix(h) {
			res.Warnings = append(res.Warnings,
				fmt.Sprintf("%s is a public suffix: allowed exactly, not its subdomains (list each site under it)", h))
			continue
		}
		hosts["*."+h] = true
	}
	addresses := map[string]bool{}
	for _, raw := range ips {
		a, err := netip.ParseAddr(strings.TrimSpace(raw))
		if err != nil {
			res.Warnings = append(res.Warnings, fmt.Sprintf("left out %q: not an IP address", raw))
			continue
		}
		a = a.Unmap()
		denied := false
		for _, p := range alwaysDenied {
			if p.Contains(a) {
				denied = true
				break
			}
		}
		if denied {
			res.Warnings = append(res.Warnings,
				fmt.Sprintf("left out %s: loopback, link-local and metadata addresses are always refused", a))
			continue
		}
		hosts[a.String()] = true
		addresses[a.String()] = true
	}
	for h := range hosts {
		res.Domains = append(res.Domains, h)
	}
	sort.Strings(res.Domains)

	var addrs []string
	for a := range addresses {
		addrs = append(addrs, a)
	}
	sort.Strings(addrs)
	for _, a := range addrs {
		// The address on every other port is refused, even inside an allowed
		// private range: with most_specific_ip_rules a rule for the address
		// beats the range's, and its port-specific allows beat its deny.
		res.DenyAddresses = append(res.DenyAddresses, a)
		for _, port := range addressPorts {
			if strings.Contains(a, ":") {
				res.AllowAddresses = append(res.AllowAddresses, "["+a+"]:"+port)
			} else {
				res.AllowAddresses = append(res.AllowAddresses, a+":"+port)
			}
		}
	}
	if private == "allow" {
		res.AllowRanges = append(res.AllowRanges, privateRanges...)
	} else {
		res.DenyRanges = append(res.DenyRanges, pullDenied...)
	}
	for _, p := range alwaysDenied {
		res.DenyRanges = append(res.DenyRanges, p.String())
	}
	return res
}

// Config renders Smokescreen's config file: where it listens, the ACL, that
// a client without a certificate takes the default role, the address rules,
// and a sentence added to every refusal.
func Config(res Result, aclPath, denyMessage string) string {
	var b strings.Builder
	b.WriteString("# Written by aclgen from the egress allow-list. Do not edit.\n")
	b.WriteString("ip: 0.0.0.0\nport: 3128\n")
	fmt.Fprintf(&b, "acl_file: %q\n", aclPath)
	b.WriteString("allow_missing_role: true\n")
	// The longest prefix decides, then a port-specific rule over an all-port
	// one: what keeps a listed address to its ports in a private range.
	b.WriteString("most_specific_ip_rules: true\n")
	b.WriteString("connect_timeout: 30s\n")
	if denyMessage != "" {
		fmt.Fprintf(&b, "deny_message_extra: %q\n", denyMessage)
	}
	list := func(key string, items []string) {
		if len(items) == 0 {
			return
		}
		b.WriteString(key + ":\n")
		for _, it := range items {
			fmt.Fprintf(&b, "  - %q\n", it)
		}
	}
	list("allow_addresses", res.AllowAddresses)
	list("deny_addresses", res.DenyAddresses)
	list("allow_ranges", res.AllowRanges)
	list("deny_ranges", res.DenyRanges)
	return b.String()
}

// ACL renders Smokescreen's hostname ACL (its v1 format, which v1.0.1 reads):
// no named services, so every client, sandboxes all, gets the default, which
// allows the listed hosts and refuses the rest. A wildcard does not reach
// across a public suffix (Smokescreen's rule, left on): *.example.com cannot
// match a bucket under s3.amazonaws.com, which anyone can claim.
func ACL(domains []string) string {
	var b strings.Builder
	b.WriteString("# Written by aclgen from the egress allow-list. Do not edit.\n")
	b.WriteString("version: v1\n")
	b.WriteString("services: []\n")
	b.WriteString("default:\n  project: agentswarms-sandboxes\n  action: enforce\n")
	if len(domains) > 0 {
		b.WriteString("  allowed_domains:\n")
		for _, d := range domains {
			fmt.Fprintf(&b, "    - %q\n", d)
		}
	}
	return b.String()
}

func readList(path string) ([]string, error) {
	f, err := os.Open(path)
	if os.IsNotExist(err) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	defer f.Close()
	return lines(f)
}

func main() {
	domainsPath := flag.String("domains", "", "allowed_domains file")
	ipsPath := flag.String("ips", "", "allowed_ips file")
	private := flag.String("private", "deny", "private ranges: allow or deny")
	aclPath := flag.String("acl", "", "where to write the ACL")
	configPath := flag.String("config", "", "where to write Smokescreen's config file")
	denyMessage := flag.String("deny-message", "", "a sentence added to every refusal")
	flag.Parse()
	if *aclPath == "" || *configPath == "" || (*private != "allow" && *private != "deny") {
		fmt.Fprintln(os.Stderr, "usage: aclgen -domains F -ips F -private allow|deny -acl OUT -config OUT [-deny-message S]")
		os.Exit(2)
	}
	domains, err := readList(*domainsPath)
	if err != nil {
		fmt.Fprintln(os.Stderr, "aclgen:", err)
		os.Exit(1)
	}
	ips, err := readList(*ipsPath)
	if err != nil {
		fmt.Fprintln(os.Stderr, "aclgen:", err)
		os.Exit(1)
	}
	res := Build(domains, ips, *private)
	for _, w := range res.Warnings {
		fmt.Fprintln(os.Stderr, "aclgen:", w)
	}
	if err := os.WriteFile(*aclPath, []byte(ACL(res.Domains)), 0o644); err != nil {
		fmt.Fprintln(os.Stderr, "aclgen:", err)
		os.Exit(1)
	}
	if err := os.WriteFile(*configPath, []byte(Config(res, *aclPath, *denyMessage)), 0o644); err != nil {
		fmt.Fprintln(os.Stderr, "aclgen:", err)
		os.Exit(1)
	}
	fmt.Fprintf(os.Stderr, "aclgen: %d host patterns, %d listed addresses\n", len(res.Domains), len(ips))
}

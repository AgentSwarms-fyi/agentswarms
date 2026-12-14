package main

import (
	"slices"
	"strings"
	"testing"
)

func TestDomainsCoverThemselvesAndTheirSubdomains(t *testing.T) {
	r := Build([]string{".pypi.org", "files.pythonhosted.org", "*.example.com", "PyPI.org"}, nil, "deny")
	want := []string{"*.example.com", "*.files.pythonhosted.org", "*.pypi.org", "example.com", "files.pythonhosted.org", "pypi.org"}
	if !slices.Equal(r.Domains, want) {
		t.Fatalf("domains = %v, want %v", r.Domains, want)
	}
}

func TestAPublicSuffixIsAllowedExactlyNeverAsAWildcard(t *testing.T) {
	// "*.github.io" would allow every site there, and Smokescreen refuses to
	// load it; "*.co.uk" would allow a whole country's domains.
	r := Build([]string{"github.io", "co.uk", "user.github.io"}, nil, "deny")
	for _, bad := range []string{"*.github.io", "*.co.uk"} {
		if slices.Contains(r.Domains, bad) {
			t.Fatalf("%s must not be allowed: %v", bad, r.Domains)
		}
	}
	for _, good := range []string{"github.io", "co.uk", "user.github.io", "*.user.github.io"} {
		if !slices.Contains(r.Domains, good) {
			t.Fatalf("%s missing: %v", good, r.Domains)
		}
	}
	if len(r.Warnings) != 2 || !strings.Contains(r.Warnings[0], "public suffix") {
		t.Fatalf("warnings = %v", r.Warnings)
	}
}

func TestWhatIsNotAHostnameIsLeftOutAndSaidSo(t *testing.T) {
	r := Build([]string{"10.0.0.1", "localhost", "bad_host.com", "-lead.com", "ok.example"}, nil, "deny")
	if !slices.Equal(r.Domains, []string{"*.ok.example", "ok.example"}) {
		t.Fatalf("domains = %v", r.Domains)
	}
	if len(r.Warnings) != 4 {
		t.Fatalf("warnings = %v", r.Warnings)
	}
}

func TestAListedAddressIsReachableOnTheObjectStoreAndWebPortsOnly(t *testing.T) {
	r := Build(nil, []string{"192.168.1.85", "2001:db8::5"}, "deny")
	for _, f := range []string{
		"192.168.1.85:80", "192.168.1.85:443", "192.168.1.85:9000", "192.168.1.85:19000",
		"[2001:db8::5]:443",
	} {
		if !slices.Contains(r.AllowAddresses, f) {
			t.Fatalf("%s missing: %v", f, r.AllowAddresses)
		}
	}
	for _, f := range r.AllowAddresses {
		if f == "192.168.1.85:22" || f == "192.168.1.85" {
			t.Fatalf("an address must not be open on every port: %s", f)
		}
	}
	// The literal is in the ACL too: the hostname ACL sees the host as named.
	if !slices.Contains(r.Domains, "192.168.1.85") || !slices.Contains(r.Domains, "2001:db8::5") {
		t.Fatalf("domains = %v", r.Domains)
	}
}

func TestLoopbackLinkLocalAndMetadataStayRefusedEvenWhenListed(t *testing.T) {
	r := Build(nil, []string{"169.254.169.254", "127.0.0.1", "::1", "fe80::1", "0.0.0.1", "100.100.100.200", "fd00:ec2::254"}, "allow")
	if len(r.AllowAddresses) != 0 {
		t.Fatalf("a refused address was allowed: %v", r.AllowAddresses)
	}
	if len(r.Domains) != 0 {
		t.Fatalf("domains = %v", r.Domains)
	}
	for _, f := range []string{"169.254.0.0/16", "127.0.0.0/8", "::1/128"} {
		if !slices.Contains(r.DenyRanges, f) {
			t.Fatalf("%s missing: %v", f, r.DenyRanges)
		}
	}
	if len(r.Warnings) != 7 {
		t.Fatalf("warnings = %v", r.Warnings)
	}
}

func TestPrivateRangesOnComposeOnly(t *testing.T) {
	compose := Build(nil, nil, "allow")
	aws := Build(nil, nil, "deny")
	for _, r := range privateRanges {
		if !slices.Contains(compose.AllowRanges, r) {
			t.Fatalf("compose lacks %s: %v", r, compose.AllowRanges)
		}
		if slices.Contains(aws.AllowRanges, r) {
			t.Fatalf("aws allows %s", r)
		}
	}
	// Pull mode names what it refuses, carrier-grade NAT and unique-local
	// IPv6 included; Compose refuses none of them.
	for _, r := range []string{"10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16", "100.64.0.0/10", "fc00::/7"} {
		if !slices.Contains(aws.DenyRanges, r) {
			t.Fatalf("aws does not refuse %s: %v", r, aws.DenyRanges)
		}
		if slices.Contains(compose.DenyRanges, r) {
			t.Fatalf("compose refuses %s", r)
		}
	}
	// A listed address inside a refused range keeps its ports: its own rules
	// are more specific than the range's.
	listed := Build(nil, []string{"100.64.3.4"}, "deny")
	if !slices.Contains(listed.AllowAddresses, "100.64.3.4:9000") {
		t.Fatalf("listed CGNAT address lost its ports: %v", listed.AllowAddresses)
	}
}

func TestTheACLRefusesWhatIsNotListedAndAllowsWhatIs(t *testing.T) {
	acl := ACL([]string{"*.pypi.org", "pypi.org"})
	for _, want := range []string{"version: v1\n", "  action: enforce\n", "  allowed_domains:\n", `    - "*.pypi.org"`} {
		if !strings.Contains(acl, want) {
			t.Fatalf("ACL lacks %q:\n%s", want, acl)
		}
	}
	// An empty list refuses everything and still loads.
	empty := ACL(nil)
	if strings.Contains(empty, "allowed_domains") || !strings.Contains(empty, "action: enforce") ||
		strings.Contains(acl, "unsafe_allow_wildcards_across_public_suffixes") {
		t.Fatalf("empty ACL:\n%s", empty)
	}
}

func TestListsSkipBlanksAndComments(t *testing.T) {
	got, err := lines(strings.NewReader("# a comment\n\n  pypi.org  \n.duckdb.org\n"))
	if err != nil || !slices.Equal(got, []string{"pypi.org", ".duckdb.org"}) {
		t.Fatalf("lines = %v, %v", got, err)
	}
}

func TestTheConfigTakesClientsWithoutACertificateAndCarriesTheRules(t *testing.T) {
	r := Build([]string{"pypi.org"}, []string{"192.168.1.85"}, "allow")
	c := Config(r, "/tmp/egress/acl.yaml", "Not on the allow-list.")
	for _, want := range []string{
		"ip: 0.0.0.0\n", "port: 3128\n", `acl_file: "/tmp/egress/acl.yaml"`,
		"allow_missing_role: true\n", `deny_message_extra: "Not on the allow-list."`,
		"allow_addresses:\n  - \"192.168.1.85:80\"", "  - \"192.168.1.85:9000\"\n",
		"allow_ranges:\n  - \"10.0.0.0/8\"", "most_specific_ip_rules: true\n",
		"deny_addresses:\n  - \"192.168.1.85\"\n",
		"deny_ranges:\n  - \"127.0.0.0/8\"",
	} {
		if !strings.Contains(c, want) {
			t.Fatalf("config lacks %q:\n%s", want, c)
		}
	}
}

func TestAListedPrivateAddressKeepsItsPortsInsideAnAllowedRange(t *testing.T) {
	// Measured on Compose: 192.168.1.85 listed, private ranges allowed, and
	// port 22 was reachable until the address had a deny of its own.
	r := Build(nil, []string{"192.168.1.85"}, "allow")
	if !slices.Equal(r.DenyAddresses, []string{"192.168.1.85"}) {
		t.Fatalf("deny addresses = %v", r.DenyAddresses)
	}
	if !slices.Contains(r.AllowAddresses, "192.168.1.85:19000") {
		t.Fatalf("allow addresses = %v", r.AllowAddresses)
	}
}

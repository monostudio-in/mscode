package com.editor.monostudio.terminal.native_termux;

import java.io.BufferedReader;
import java.io.IOException;
import java.io.Reader;
import java.io.StringReader;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;

/**
 * Pure-Java parser for Debian / Termux APT `Packages` index files.
 *
 * Parses:
 *  - Package, Version, Architecture, Filename, SHA256
 *  - Pre-Depends & Depends (including OR alternatives `a | b`, version clauses `(>= 1.2)`,
 *    and architecture qualifiers `:any`)
 *  - Provides (virtual package names, stripping optional `(= ver)`)
 *  - Multi-line folded RFC822 continuation lines (leading space/tab)
 */
public final class PackagesIndexParser {

    /** Parsed index mapping concrete package names and virtual Provides. */
    public static final class PackagesIndex {
        private final Map<String, DebianPackageEntry> byName;
        private final Map<String, List<String>> providersByVirtual;

        public PackagesIndex(
                Map<String, DebianPackageEntry> byName,
                Map<String, List<String>> providersByVirtual) {
            this.byName = Collections.unmodifiableMap(byName);
            this.providersByVirtual = Collections.unmodifiableMap(providersByVirtual);
        }

        public DebianPackageEntry get(String pkgName) {
            return byName.get(pkgName);
        }

        public boolean contains(String pkgName) {
            return byName.containsKey(pkgName);
        }

        public List<String> getProviders(String virtualName) {
            List<String> list = providersByVirtual.get(virtualName);
            return list != null ? list : Collections.emptyList();
        }

        public int size() {
            return byName.size();
        }

        public Map<String, DebianPackageEntry> allEntries() {
            return byName;
        }
    }

    private PackagesIndexParser() {}

    public static PackagesIndex parse(String content) throws IOException {
        return parse(new StringReader(content != null ? content : ""));
    }

    public static PackagesIndex parse(Reader reader) throws IOException {
        Map<String, DebianPackageEntry> byName = new LinkedHashMap<>();
        Map<String, List<String>> providers = new HashMap<>();

        BufferedReader br = (reader instanceof BufferedReader)
                ? (BufferedReader) reader
                : new BufferedReader(reader);

        Map<String, StringBuilder> fields = new HashMap<>();
        String lastKey = null;

        String line;
        while ((line = br.readLine()) != null) {
            if (line.trim().isEmpty()) {
                flushStanza(fields, byName, providers);
                fields.clear();
                lastKey = null;
                continue;
            }
            if ((line.startsWith(" ") || line.startsWith("\t")) && lastKey != null) {
                StringBuilder sb = fields.get(lastKey);
                if (sb != null) {
                    sb.append(' ').append(line.trim());
                }
                continue;
            }
            int colon = line.indexOf(':');
            if (colon <= 0) {
                lastKey = null;
                continue;
            }
            String key = line.substring(0, colon).trim().toLowerCase(Locale.ROOT);
            String val = line.substring(colon + 1).trim();
            fields.put(key, new StringBuilder(val));
            lastKey = key;
        }

        if (!fields.isEmpty()) {
            flushStanza(fields, byName, providers);
        }

        return new PackagesIndex(byName, providers);
    }

    private static void flushStanza(
            Map<String, StringBuilder> fields,
            Map<String, DebianPackageEntry> byName,
            Map<String, List<String>> providers) {
        String name = field(fields, "package");
        String filename = field(fields, "filename");
        if (name == null || name.isEmpty() || filename == null || filename.isEmpty()) {
            return;
        }

        String version = field(fields, "version");
        String arch = field(fields, "architecture");
        String sha256 = field(fields, "sha256");
        List<List<String>> preDeps = parseDependencyGroups(field(fields, "pre-depends"));
        List<List<String>> deps = parseDependencyGroups(field(fields, "depends"));
        List<String> provList = parseProvides(field(fields, "provides"));

        DebianPackageEntry entry = new DebianPackageEntry(
                name, version, arch, filename, sha256, preDeps, deps, provList);

        // If duplicate stanza exists in index, prefer higher Debian version (or latest entry).
        DebianPackageEntry existing = byName.get(name);
        if (existing == null || compareDebianVersion(entry.version, existing.version) >= 0) {
            byName.put(name, entry);
        }

        for (String virtualPkg : provList) {
            List<String> list = providers.computeIfAbsent(virtualPkg, k -> new ArrayList<>());
            if (!list.contains(name)) {
                list.add(name);
            }
        }
    }

    private static String field(Map<String, StringBuilder> fields, String key) {
        StringBuilder sb = fields.get(key);
        return sb != null ? sb.toString().trim() : "";
    }

    /**
     * Parses a Debian Depends/Pre-Depends field like:
     *   "libc++ (>= 27), zlib | libz, libicu:any (>= 74.1)"
     * into: [["libc++"], ["zlib", "libz"], ["libicu"]].
     */
    public static List<List<String>> parseDependencyGroups(String raw) {
        if (raw == null || raw.trim().isEmpty()) {
            return Collections.emptyList();
        }
        List<List<String>> groups = new ArrayList<>();
        String[] clauses = raw.split(",");
        for (String clause : clauses) {
            String trimmed = clause.trim();
            if (trimmed.isEmpty()) continue;
            String[] alts = trimmed.split("\\|");
            List<String> group = new ArrayList<>();
            for (String alt : alts) {
                String clean = stripPackageQualifiers(alt);
                if (!clean.isEmpty() && !group.contains(clean)) {
                    group.add(clean);
                }
            }
            if (!group.isEmpty()) {
                groups.add(Collections.unmodifiableList(group));
            }
        }
        return groups;
    }

    /** Parses a Debian Provides field like "node-lts (= 22.0), javascript-runtime". */
    public static List<String> parseProvides(String raw) {
        if (raw == null || raw.trim().isEmpty()) {
            return Collections.emptyList();
        }
        List<String> out = new ArrayList<>();
        String[] parts = raw.split(",");
        for (String part : parts) {
            String clean = stripPackageQualifiers(part);
            if (!clean.isEmpty() && !out.contains(clean)) {
                out.add(clean);
            }
        }
        return out;
    }

    /** Strips "(>= 1.0)" version constraints and ":any" multiarch qualifiers. */
    public static String stripPackageQualifiers(String token) {
        if (token == null) return "";
        String s = token.trim();
        int paren = s.indexOf('(');
        if (paren >= 0) {
            s = s.substring(0, paren).trim();
        }
        int colon = s.indexOf(':');
        if (colon >= 0) {
            s = s.substring(0, colon).trim();
        }
        return s;
    }

    /**
     * Lightweight Debian version comparator (epoch:upstream-revision) supporting
     * numeric runs and `~` tilde sorting earlier than everything.
     */
    public static int compareDebianVersion(String a, String b) {
        if (a == null) a = "";
        if (b == null) b = "";
        if (a.equals(b)) return 0;

        int epochA = parseEpoch(a);
        int epochB = parseEpoch(b);
        if (epochA != epochB) return Integer.compare(epochA, epochB);

        String restA = stripEpoch(a);
        String restB = stripEpoch(b);

        int ia = 0, ib = 0;
        int la = restA.length(), lb = restB.length();
        while (ia < la || ib < lb) {
            // Compare non-digit prefix
            while ((ia < la && !isAsciiDigit(restA.charAt(ia)))
                    || (ib < lb && !isAsciiDigit(restB.charAt(ib)))) {
                int ca = (ia < la && !isAsciiDigit(restA.charAt(ia)))
                        ? debianCharOrder(restA.charAt(ia++)) : 0;
                int cb = (ib < lb && !isAsciiDigit(restB.charAt(ib)))
                        ? debianCharOrder(restB.charAt(ib++)) : 0;
                if (ca != cb) return Integer.compare(ca, cb);
            }
            // Skip leading zeros
            while (ia < la && restA.charAt(ia) == '0') ia++;
            while (ib < lb && restB.charAt(ib) == '0') ib++;
            // Compare numeric runs
            int startA = ia, startB = ib;
            while (ia < la && isAsciiDigit(restA.charAt(ia))) ia++;
            while (ib < lb && isAsciiDigit(restB.charAt(ib))) ib++;
            int lenA = ia - startA;
            int lenB = ib - startB;
            if (lenA != lenB) return Integer.compare(lenA, lenB);
            for (int k = 0; k < lenA; k++) {
                char da = restA.charAt(startA + k);
                char db = restB.charAt(startB + k);
                if (da != db) return Character.compare(da, db);
            }
        }
        return 0;
    }

    private static int parseEpoch(String v) {
        int colon = v.indexOf(':');
        if (colon <= 0) return 0;
        try {
            return Integer.parseInt(v.substring(0, colon));
        } catch (NumberFormatException e) {
            return 0;
        }
    }

    private static String stripEpoch(String v) {
        int colon = v.indexOf(':');
        return colon >= 0 ? v.substring(colon + 1) : v;
    }

    private static boolean isAsciiDigit(char c) {
        return c >= '0' && c <= '9';
    }

    private static int debianCharOrder(char c) {
        if (c == '~') return -1;
        if (Character.isLetter(c)) return c;
        return c + 256;
    }
}

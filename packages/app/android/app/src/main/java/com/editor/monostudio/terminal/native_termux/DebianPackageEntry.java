package com.editor.monostudio.terminal.native_termux;

import java.util.Collections;
import java.util.List;

/**
 * Immutable representation of a single package stanza from a Debian/Termux Packages index.
 * Pure Java (no Android framework dependencies) so it can be unit-tested on JVM.
 */
public final class DebianPackageEntry {

    public final String name;
    public final String version;
    public final String architecture;
    public final String filename;
    public final String sha256;
    /** Each inner list is an OR-alternative group (e.g. "a | b" -> ["a", "b"]). */
    public final List<List<String>> preDepends;
    /** Each inner list is an OR-alternative group (e.g. "a | b" -> ["a", "b"]). */
    public final List<List<String>> depends;
    /** Virtual package names provided by this concrete package. */
    public final List<String> provides;

    public DebianPackageEntry(
            String name,
            String version,
            String architecture,
            String filename,
            String sha256,
            List<List<String>> preDepends,
            List<List<String>> depends,
            List<String> provides) {
        this.name = name;
        this.version = version != null ? version : "";
        this.architecture = architecture != null ? architecture : "";
        this.filename = filename != null ? filename : "";
        this.sha256 = sha256 != null ? sha256.toLowerCase(java.util.Locale.ROOT) : "";
        this.preDepends = preDepends != null
                ? Collections.unmodifiableList(preDepends)
                : Collections.emptyList();
        this.depends = depends != null
                ? Collections.unmodifiableList(depends)
                : Collections.emptyList();
        this.provides = provides != null
                ? Collections.unmodifiableList(provides)
                : Collections.emptyList();
    }

    @Override
    public String toString() {
        return name + "=" + version + " (" + architecture + ")";
    }
}

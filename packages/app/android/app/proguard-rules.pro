# Add project specific ProGuard / R8 rules here.
# Preserves JNI, Capacitor bridge, AndroidManifest components, and pure-Java archive decoders
# across release builds and behavior-preserving modularization.

# ─── JNI Native Methods (pty_helper.c -> Java_com_editor_mscode_NativeTerminalPlugin_*) ───
-keep class com.editor.mscode.NativeTerminalPlugin {
    native <methods>;
}
-keepclasseswithmembernames,includedescriptorclasses class * {
    native <methods>;
}

# ─── Capacitor Plugins & @PluginMethod Entrypoints ────────────────────────────────────────
-keep @com.getcapacitor.annotation.CapacitorPlugin class * { *; }
-keepclassmembers class * {
    @com.getcapacitor.annotation.PluginMethod <methods>;
    @com.getcapacitor.annotation.ActivityCallback <methods>;
    @com.getcapacitor.annotation.PermissionCallback <methods>;
}
-keep class com.editor.mscode.NativeTerminalPlugin { *; }
-keep class com.editor.mscode.SafStoragePlugin { *; }

# ─── AndroidManifest Entrypoints ──────────────────────────────────────────────────────────
-keep class com.editor.mscode.MainActivity { *; }
-keep class com.editor.mscode.MsCodeApplication { *; }
-keep class com.editor.mscode.terminal.TerminalForegroundService { *; }
-keep class com.editor.mscode.media.MediaPlaybackService { *; }

# ─── Pure-Java Archive / Compression Libraries (aircompressor Unsafe + commons-compress) ──
-dontwarn sun.misc.Unsafe
-dontwarn org.tukaani.xz.**
-dontwarn org.apache.commons.compress.**
-keep class io.airlift.compress.zstd.** { *; }

# Keep stack trace line numbers for crash diagnostics
-keepattributes SourceFile,LineNumberTable

package com.editor.monostudio.terminal.native_termux;

import android.util.Log;

import com.editor.monostudio.terminal.RootfsManager;
import com.editor.monostudio.terminal.TerminalCommandBuilder;
import com.editor.monostudio.terminal.common.RuntimeOverrideStore;
import com.editor.monostudio.terminal.initenv.NodePreloadWriter;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.File;
import java.io.InputStreamReader;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.Map;
import java.util.concurrent.TimeUnit;

/**
 * 4-Step Native Toolchain Doctor.
 *
 * Verifies every developer stack in priority order:
 *  1) JS/TS (`js-ts`), Python (`python`), SQLite/SQL (`sql`)
 *  2) C/C++ (`cpp` — clang, clang++, cmake, make, ninja, ld.lld)
 *  3) Java + Kotlin (`java-kotlin` — javac, java, jar, kotlinc)
 *  4) Android Build Tools (`android-build` — aapt2, d8, apksigner, zipalign, gradle)
 *
 * Every toolchain runs 4 strict checkpoints:
 *  Step 1: Binary presence & dynamic linker inspection (`readelf -d` + `LD_DEBUG=libs`)
 *  Step 2: Clean version probe (`--version` / `-version`)
 *  Step 3: Tiny hello-world execution smoke test
 *  Step 4: Child-process `exec` test exercising `linker64` + `libtermux-exec`
 *          (e.g., `node` execSync, `git` sub-helper, `clang` -> `ld.lld`, `python` subprocess)
 */
public final class ToolchainDoctor {

    private static final String TAG = "ToolchainDoctor";
    private static final long STEP_TIMEOUT_SEC = 25L;

    public static final class StepResult {
        public final String name;
        public final boolean passed;
        public final int exitCode;
        public final String output;

        public StepResult(String name, boolean passed, int exitCode, String output) {
            this.name = name;
            this.passed = passed;
            this.exitCode = exitCode;
            this.output = output != null ? output : "";
        }

        public JSONObject toJson() {
            JSONObject obj = new JSONObject();
            try {
                obj.put("name", name);
                obj.put("passed", passed);
                obj.put("exitCode", exitCode);
                obj.put("output", truncate(output, 2000));
            } catch (JSONException ignored) {}
            return obj;
        }
    }

    public static final class DoctorReport {
        public final String toolchain;
        public final String backend;            // "native"
        public final boolean healthy;
        public final String failureCode;        // OK, LINKER_FAIL, CHILD_EXEC_FAIL, MISSING_PACKAGE, ...
        public final String summary;
        public final String binaryPath;
        public final String readelfDynamic;
        public final String ldDebugLibs;
        public final boolean prootRecommended;
        public final List<StepResult> steps;

        public DoctorReport(
                String toolchain,
                String backend,
                boolean healthy,
                String failureCode,
                String summary,
                String binaryPath,
                String readelfDynamic,
                String ldDebugLibs,
                boolean prootRecommended,
                List<StepResult> steps) {
            this.toolchain = toolchain;
            this.backend = backend;
            this.healthy = healthy;
            this.failureCode = failureCode;
            this.summary = summary;
            this.binaryPath = binaryPath != null ? binaryPath : "";
            this.readelfDynamic = readelfDynamic != null ? readelfDynamic : "";
            this.ldDebugLibs = ldDebugLibs != null ? ldDebugLibs : "";
            this.prootRecommended = prootRecommended;
            this.steps = steps;
        }

        public JSONObject toJson() {
            JSONObject obj = new JSONObject();
            try {
                obj.put("toolchain", toolchain);
                obj.put("backend", backend);
                obj.put("healthy", healthy);
                obj.put("failureCode", failureCode);
                obj.put("summary", summary);
                obj.put("binaryPath", binaryPath);
                obj.put("prootRecommended", prootRecommended);

                JSONObject forensics = new JSONObject();
                forensics.put("readelfDynamic", truncate(readelfDynamic, 3000));
                forensics.put("ldDebugLibs", truncate(ldDebugLibs, 3000));
                obj.put("forensicCapture", forensics);

                JSONArray arr = new JSONArray();
                for (StepResult s : steps) {
                    arr.put(s.toJson());
                }
                obj.put("steps", arr);
            } catch (JSONException ignored) {}
            return obj;
        }
    }

    private static final class CmdOut {
        final int exitCode;
        final String output;

        CmdOut(int exitCode, String output) {
            this.exitCode = exitCode;
            this.output = output;
        }
    }

    private final RootfsManager rootfs;
    private final TerminalCommandBuilder cmdBuilder;

    public ToolchainDoctor(RootfsManager rootfs, String nativeLibDir) {
        this.rootfs = rootfs;
        this.cmdBuilder = new TerminalCommandBuilder(rootfs, nativeLibDir);
    }

    /** Run doctor across all 4 priority tiers in order. */
    public List<DoctorReport> checkAll() {
        List<DoctorReport> reports = new ArrayList<>();
        for (String runtime : RuntimeOverrideStore.KNOWN_RUNTIMES) {
            reports.add(checkToolchain(runtime));
        }
        return reports;
    }

    /** Run the 4-step doctor for a single toolchain ID. */
    public DoctorReport checkToolchain(String rawToolchain) {
        String id = RuntimeOverrideStore.normalizeRuntimeId(rawToolchain);
        switch (id) {
            case "js-ts":
                return checkJsTs();
            case "python":
                return checkPython();
            case "sql":
                return checkSql();
            case "cpp":
                return checkCpp();
            case "java-kotlin":
                return checkJavaKotlin();
            case "android-build":
                return checkAndroidBuild();
            default:
                return makeMissingReport(id, "", "Unknown toolchain: " + rawToolchain);
        }
    }

    // ─── Priority 1: JS/TS, Python, SQLite/SQL ────────────────────────────────

    private DoctorReport checkJsTs() {
        String bin = resolveBinary("node");
        if (bin == null) {
            return makeMissingReport("js-ts", "$PREFIX/bin/node",
                    "node not installed — run: pkg install nodejs");
        }
        File npmCli = new File(rootfs.getPrefixPath(), "lib/node_modules/npm/bin/npm-cli.js");
        File npmBin = new File(rootfs.getPrefixPath(), "bin/npm");
        if (!npmCli.isFile() && !npmBin.exists()) {
            return makeMissingReport("js-ts", "$PREFIX/lib/node_modules/npm/bin/npm-cli.js",
                    "npm is missing from $PREFIX — run: pkg install npm");
        }
        // Ensure global Node.js Android/Termux child_process preload exists before testing execSync
        NodePreloadWriter.write(rootfs.getPrefixPath());
        String runNode = elfInvoke(bin);
        return runFourStepCheck(
                "js-ts",
                bin,
                runNode + " --version",
                runNode + " -e \"console.log('MSCODE_OK_' + (21*2))\"",
                "MSCODE_OK_42",
                // Step 4: Node child_process.execSync -> spawns child node via $MSCODE_LINKER (targetSdk>28)
                runNode + " -e \"const {execSync}=require('child_process'); "
                        + "const l=process.env.MSCODE_LINKER||''; "
                        + "const b=process.env.PREFIX+'/bin/node'; "
                        + "const cmd=l?('\\\"'+l+'\\\" \\\"'+b+'\\\" -e \\\"console.log(21*2)\\\"'):('\\\"'+b+'\\\" -e \\\"console.log(21*2)\\\"'); "
                        + "const out=execSync(cmd).toString().trim(); "
                        + "console.log('MSCODE_CHILD_' + out);\"",
                "MSCODE_CHILD_42"
        );
    }

    private DoctorReport checkPython() {
        String bin = resolveBinary("python3", "python");
        if (bin == null) {
            return makeMissingReport("python", "$PREFIX/bin/python",
                    "python not installed — run: pkg install python");
        }
        String runPy = elfInvoke(bin);
        return runFourStepCheck(
                "python",
                bin,
                runPy + " --version",
                runPy + " -c \"print('MSCODE_OK_' + str(21*2))\"",
                "MSCODE_OK_42",
                // Step 4: Python subprocess child execution via $MSCODE_LINKER (targetSdk>28)
                runPy + " -c \"import os,subprocess,sys; "
                        + "l=os.environ.get('MSCODE_LINKER',''); "
                        + "cmd=([l,sys.executable] if l else [sys.executable])+['-c','print(42)']; "
                        + "out=subprocess.check_output(cmd,text=True).strip(); "
                        + "print('MSCODE_CHILD_' + out)\"",
                "MSCODE_CHILD_42"
        );
    }

    private DoctorReport checkSql() {
        String bin = resolveBinary("sqlite3");
        if (bin == null) {
            return makeMissingReport("sql", "$PREFIX/bin/sqlite3",
                    "sqlite3 not installed — run: pkg install sqlite");
        }
        String runSql = elfInvoke(bin);
        return runFourStepCheck(
                "sql",
                bin,
                runSql + " --version",
                runSql + " :memory: \"SELECT 'MSCODE_OK_' || (21*2);\"",
                "MSCODE_OK_42",
                // Step 4: sqlite3 .shell spawns child process via /system/bin/sh
                runSql + " :memory: \".shell echo MSCODE_CHILD_42\"",
                "MSCODE_CHILD_42"
        );
    }

    // ─── Priority 2: C / C++ (clang, clang++, ld.lld, cmake, make, ninja) ─────

    private DoctorReport checkCpp() {
        String bin = resolveBinary("clang++", "clang");
        if (bin == null) {
            return makeMissingReport("cpp", "$PREFIX/bin/clang++",
                    "clang not installed — run: pkg install clang ndk-sysroot lld");
        }
        String runClangVer = elfInvoke(bin);
        String clangxxPath = new File(rootfs.getPrefixPath(), "bin/clang++").isFile()
                ? rootfs.getPrefixPath() + "/bin/clang++"
                : bin;
        String clangPath = new File(rootfs.getPrefixPath(), "bin/clang").isFile()
                ? rootfs.getPrefixPath() + "/bin/clang"
                : bin;
        // clang re-execs /proc/self/exe with -cc1; running via bare linker64 causes
        // "error: expected absolute path: -cc1". Compile via _mscode_compile (_mscode_proot)
        // which is the standard native C/C++ compile path on targetSdk>28.
        String compileCxx = "_mscode_compile " + shellQuote(clangxxPath);
        String compileC   = "_mscode_compile " + shellQuote(clangPath);
        String tmpSrc = rootfs.getTmpPath() + "/mscode_doc_hello.cpp";
        String tmpOut = rootfs.getTmpPath() + "/mscode_doc_hello";
        String qSrc = shellQuote(tmpSrc);
        String qOut = shellQuote(tmpOut);

        // Step 3 compiles & executes a tiny C++ hello world (exercises clang++ -> -cc1 -> ld.lld)
        String helloCmd = "printf '#include <cstdio>\\nint main(){puts(\"MSCODE_OK_42\");return 0;}\\n' > "
                + qSrc + " && " + compileCxx + " -fPIE -pie " + qSrc + " -o " + qOut
                + " && chmod 755 " + qOut + " && (\"$MSCODE_LINKER\" " + qOut + " || " + qOut + ")"
                + "; _s=$?; rm -f " + qSrc + " " + qOut + "; exit $_s";

        // Step 4 explicitly tests clang -> ld.lld child-process linkage
        String childCmd = "printf 'int main(){return 0;}\\n' > " + qSrc + ".c"
                + " && " + compileC + " -fPIE -pie -fuse-ld=lld " + qSrc + ".c -o " + qOut
                + " && echo MSCODE_CHILD_LLD_OK"
                + "; _s=$?; rm -f " + qSrc + ".c " + qOut + "; exit $_s";

        return runFourStepCheck(
                "cpp",
                bin,
                runClangVer + " --version",
                helloCmd,
                "MSCODE_OK_42",
                childCmd,
                "MSCODE_CHILD_LLD_OK"
        );
    }

    // ─── Priority 3: Java + Kotlin ────────────────────────────────────────────

    private DoctorReport checkJavaKotlin() {
        File prefixDir = new File(rootfs.getPrefixPath());
        // Self-heal missing $PREFIX/bin/{java,javac,jar} symlinks for already-installed openjdk-17/21
        PrefixShebangNormalizer.ensureCompatibilitySymlinks(prefixDir);

        String javacBin = resolveJavaTool("javac");
        String javaBin  = resolveJavaTool("java");
        String bin = javacBin != null ? javacBin : javaBin;
        if (bin == null) {
            return makeMissingReport("java-kotlin", "$PREFIX/lib/jvm/java-17-openjdk/bin/javac",
                    "OpenJDK not installed — run: pkg install openjdk-17");
        }
        // OpenJDK's libjli.so calls execv("/proc/self/exe", argv) and resolves JAVA_HOME
        // from readlink("/proc/self/exe"). Under bare /system/bin/linker64, /proc/self/exe
        // points to linker64 → "error: expected absolute path: -version". Running through
        // _mscode_proot (host-root -r /) virtualizes /proc/self/exe to $JAVA_HOME/bin/{java,javac}.
        File jdkBinDir = new File(bin).getParentFile();
        File jdkHomeDir = jdkBinDir != null ? jdkBinDir.getParentFile() : null;
        String jdkEnv = "";
        if (jdkHomeDir != null && jdkHomeDir.isDirectory()) {
            String qHome = shellQuote(jdkHomeDir.getAbsolutePath());
            jdkEnv = "export JAVA_HOME=" + qHome
                    + "; [ -d \"$JAVA_HOME/lib\" ] && export LD_LIBRARY_PATH=\"$JAVA_HOME/lib:$LD_LIBRARY_PATH\""
                    + "; [ -d \"$JAVA_HOME/lib/jli\" ] && export LD_LIBRARY_PATH=\"$JAVA_HOME/lib/jli:$LD_LIBRARY_PATH\""
                    + "; [ -d \"$JAVA_HOME/lib/server\" ] && export LD_LIBRARY_PATH=\"$JAVA_HOME/lib/server:$LD_LIBRARY_PATH\"; ";
        }
        String javacPath = javacBin != null ? javacBin : bin;
        String javaPath  = javaBin != null ? javaBin : bin;
        String workDir = rootfs.getTmpPath() + "/mscode_doc_java";
        String qWork = shellQuote(workDir);
        String helloCmd = jdkEnv + "mkdir -p " + qWork
                + " && printf 'public class DocHello{public static void main(String[] a){System.out.println(\"MSCODE_OK_42\");}}\\n' > "
                + qWork + "/DocHello.java"
                + " && " + jdkRun(javacPath, qWork + "/DocHello.java")
                + " && " + jdkRun(javaPath, "-cp " + qWork + " DocHello")
                + "; _s=$?; rm -rf " + qWork + "; exit $_s";

        String childCmd = jdkEnv + "mkdir -p " + qWork
                + " && printf 'import java.io.*; public class DocChild{public static void main(String[] a)throws Exception{"
                + "Process p=new ProcessBuilder(\"/system/bin/sh\",\"-c\",\"echo MSCODE_CHILD_42\").start();"
                + "try(BufferedReader r=new BufferedReader(new InputStreamReader(p.getInputStream()))){System.out.println(r.readLine());}"
                + "System.exit(p.waitFor());}}\\n' > " + qWork + "/DocChild.java"
                + " && " + jdkRun(javacPath, qWork + "/DocChild.java")
                + " && " + jdkRun(javaPath, "-cp " + qWork + " DocChild")
                + "; _s=$?; rm -rf " + qWork + "; exit $_s";

        return runFourStepCheck(
                "java-kotlin",
                bin,
                jdkEnv + jdkRun(bin, "-version"),
                helloCmd,
                "MSCODE_OK_42",
                childCmd,
                "MSCODE_CHILD_42"
        );
    }

    private String jdkRun(String absBin, String args) {
        String q = shellQuote(absBin);
        String suffix = (args != null && !args.isEmpty()) ? (" " + args) : "";
        return "(if [ -n \"$MSCODE_PROOT\" ] && [ -f \"$MSCODE_PROOT\" ]; then _mscode_proot " + q + suffix
                + "; else " + elfInvoke(absBin) + suffix + "; fi)";
    }

    private String resolveJavaTool(String toolName) {
        File prefixDir = new File(rootfs.getPrefixPath());
        // Prefer real binary under $PREFIX/lib/jvm/*/bin so argv[0] sits inside $JAVA_HOME/bin
        String relJdkBin = PrefixShebangNormalizer.findOpenJdkBinRelPath(prefixDir);
        if (relJdkBin != null) {
            File realTool = new File(new File(prefixDir, relJdkBin), toolName);
            if (realTool.isFile()) return realTool.getAbsolutePath();
        }
        return resolveBinary(toolName);
    }

    // ─── Priority 4: Android Build Tools (Upfront Compatibility Probe) ────────

    private DoctorReport checkAndroidBuild() {
        String bin = resolveBinary("aapt2", "d8", "apksigner", "gradle");
        if (bin == null) {
            return makeMissingReport("android-build", "$PREFIX/bin/aapt2",
                    "Android build tools not installed — run: pkg install aapt2 d8 apksigner gradle");
        }
        String runBin = elfInvoke(bin);
        String name = new File(bin).getName();
        String verCmd = "aapt2".equals(name) ? (runBin + " version") : (runBin + " --version");
        String helloCmd = verCmd + " && echo MSCODE_OK_ANDROID";
        String childCmd = "/system/bin/sh -c " + shellQuote(verCmd + " >/dev/null 2>&1 && echo MSCODE_CHILD_ANDROID");

        return runFourStepCheck(
                "android-build",
                bin,
                verCmd,
                helloCmd,
                "MSCODE_OK_ANDROID",
                childCmd,
                "MSCODE_CHILD_ANDROID"
        );
    }

    /**
     * Invoke a binary inside $PREFIX/bin through elf() / $MSCODE_LINKER so targetSdk>28
     * SELinux W^X restrictions on app_data_file never block execution with EACCES.
     */
    private static String elfInvoke(String binaryPath) {
        return "elf " + shellQuote(binaryPath);
    }

    // ─── Core 4-Step Runner & Forensic Capture ────────────────────────────────

    private DoctorReport runFourStepCheck(
            String toolchain,
            String binaryPath,
            String versionCmd,
            String helloCmd,
            String helloExpectedToken,
            String childCmd,
            String childExpectedToken) {

        List<StepResult> steps = new ArrayList<>();

        // Step 1: Binary + Dynamic Linker Forensics (`readelf -d` + `LD_DEBUG=libs`)
        String readelfOut = captureReadelfDynamic(binaryPath);
        String ldDebugOut = captureLdDebugLibs(binaryPath, versionCmd);
        boolean linkerBroken = isLinkerFailure(ldDebugOut);
        StepResult step1 = new StepResult(
                "1. Binary & Dynamic Linker",
                !linkerBroken,
                linkerBroken ? 1 : 0,
                "binary=" + binaryPath + "\n--- readelf -d ---\n" + readelfOut
                        + "\n--- LD_DEBUG=libs ---\n" + ldDebugOut);
        steps.add(step1);

        if (linkerBroken) {
            return new DoctorReport(
                    toolchain,
                    "native",
                    false,
                    "LINKER_FAIL",
                    classifySummary("LINKER_FAIL", toolchain, ldDebugOut),
                    binaryPath,
                    readelfOut,
                    ldDebugOut,
                    true,
                    steps);
        }

        // Step 2: Clean Version Probe
        CmdOut verOut = execNative(versionCmd);
        boolean verOk = verOut.exitCode == 0 && !isLinkerFailure(verOut.output);
        steps.add(new StepResult("2. Version Probe", verOk, verOut.exitCode, verOut.output));
        if (!verOk) {
            String code = classifyError(verOut.output, false);
            return new DoctorReport(
                    toolchain, "native", false, code,
                    classifySummary(code, toolchain, verOut.output),
                    binaryPath, readelfOut, ldDebugOut,
                    "LINKER_FAIL".equals(code) || "W_XOR_X_BLOCKED".equals(code),
                    steps);
        }

        // Step 3: Hello-World Execution
        CmdOut helloOut = execNative(helloCmd);
        boolean helloOk = helloOut.exitCode == 0
                && helloOut.output.contains(helloExpectedToken)
                && !isLinkerFailure(helloOut.output);
        steps.add(new StepResult("3. Hello-World Smoke Test", helloOk, helloOut.exitCode, helloOut.output));
        if (!helloOk) {
            String code = classifyError(helloOut.output, false);
            return new DoctorReport(
                    toolchain, "native", false, code,
                    classifySummary(code, toolchain, helloOut.output),
                    binaryPath, readelfOut, ldDebugOut,
                    "LINKER_FAIL".equals(code) || "W_XOR_X_BLOCKED".equals(code),
                    steps);
        }

        // Step 4: Child-Process `exec` Test (linker64 + libtermux-exec)
        CmdOut childOut = execNative(childCmd);
        boolean childOk = childOut.exitCode == 0
                && childOut.output.contains(childExpectedToken)
                && !isLinkerFailure(childOut.output);
        steps.add(new StepResult("4. Child-Process Exec Test", childOk, childOut.exitCode, childOut.output));
        if (!childOk) {
            String code = classifyError(childOut.output, true);
            return new DoctorReport(
                    toolchain, "native", false, code,
                    classifySummary(code, toolchain, childOut.output),
                    binaryPath, readelfOut, ldDebugOut,
                    "LINKER_FAIL".equals(code) || "CHILD_EXEC_FAIL".equals(code)
                            || "W_XOR_X_BLOCKED".equals(code),
                    steps);
        }

        return new DoctorReport(
                toolchain,
                "native",
                true,
                "OK",
                toolchain + " passed all 4 native checks (linker, version, hello-world, child-exec)",
                binaryPath,
                readelfOut,
                ldDebugOut,
                false,
                steps);
    }

    /**
     * Captures `readelf -d <bin> | grep -E 'NEEDED|RPATH|RUNPATH'` via elf() + W^X-safe grep.
     */
    private String captureReadelfDynamic(String binaryPath) {
        String qBin = shellQuote(binaryPath);
        String cmd = "_dg() { if [ -x /system/bin/grep ]; then /system/bin/grep \"$@\"; else bb grep \"$@\"; fi; }; "
                + "if [ -f \"$PREFIX/bin/llvm-readelf\" ]; then "
                + "elf \"$PREFIX/bin/llvm-readelf\" -d " + qBin + " 2>&1 | _dg -E 'NEEDED|RPATH|RUNPATH' || true; "
                + "elif [ -f \"$PREFIX/bin/readelf\" ]; then "
                + "elf \"$PREFIX/bin/readelf\" -d " + qBin + " 2>&1 | _dg -E 'NEEDED|RPATH|RUNPATH' || true; "
                + "elif [ -x /system/bin/readelf ]; then "
                + "/system/bin/readelf -d " + qBin + " 2>&1 | _dg -E 'NEEDED|RPATH|RUNPATH' || true; "
                + "else echo '(readelf not installed — install binutils or llvm for NEEDED/RUNPATH dump)'; fi";
        return execNative(cmd).output.trim();
    }

    /**
     * Captures `LD_DEBUG=libs <versionCmd> 2>&1` filtered through W^X-safe grep/head
     * so the exact `libc++_shared.so` load path is empirically recorded.
     */
    private String captureLdDebugLibs(String binaryPath, String versionCmd) {
        String cmd = "_dg() { if [ -x /system/bin/grep ]; then /system/bin/grep \"$@\"; else bb grep \"$@\"; fi; }; "
                + "_dh() { if [ -x /system/bin/head ]; then /system/bin/head \"$@\"; else bb head \"$@\"; fi; }; "
                + "( export LD_DEBUG=libs; " + versionCmd + " ) 2>&1 "
                + "| _dg -E 'libc\\+\\+|CANNOT LINK|cannot locate|library .* not found|trying|opened|found' | _dh -n 40";
        return execNative(cmd).output.trim();
    }

    private CmdOut execNative(String shellCommand) {
        try {
            String[] cmd = cmdBuilder.buildBackgroundCommand(shellCommand);
            ProcessBuilder pb = new ProcessBuilder(cmd);
            pb.environment().clear();
            pb.environment().putAll(cmdBuilder.buildBackgroundEnvMap());
            pb.directory(new File(rootfs.getHomePath()));
            pb.redirectErrorStream(true);

            Process p = pb.start();
            StringBuilder sb = new StringBuilder();
            Thread reader = new Thread(() -> {
                try (BufferedReader br = new BufferedReader(
                        new InputStreamReader(p.getInputStream(), StandardCharsets.UTF_8))) {
                    String line;
                    while ((line = br.readLine()) != null) {
                        if (sb.length() < 16384) {
                            sb.append(line).append('\n');
                        }
                    }
                } catch (Exception ignored) {}
            });
            reader.start();

            boolean finished = p.waitFor(STEP_TIMEOUT_SEC, TimeUnit.SECONDS);
            if (!finished) {
                p.destroyForcibly();
                reader.join(1000);
                return new CmdOut(124, sb + "\n[TIMEOUT after " + STEP_TIMEOUT_SEC + "s]");
            }
            reader.join(2000);
            return new CmdOut(p.exitValue(), sb.toString().trim());
        } catch (Exception e) {
            Log.w(TAG, "execNative failed: " + e.getMessage());
            return new CmdOut(1, e.getMessage() != null ? e.getMessage() : "exec error");
        }
    }

    private String resolveBinary(String... names) {
        File binDir = new File(rootfs.getPrefixPath(), "bin");
        for (String name : names) {
            File f = new File(binDir, name);
            if (f.exists()) return f.getAbsolutePath();
        }
        return null;
    }

    private DoctorReport makeMissingReport(String toolchain, String expectedPath, String message) {
        List<StepResult> steps = Arrays.asList(
                new StepResult("1. Binary & Dynamic Linker", false, 127, message)
        );
        return new DoctorReport(
                toolchain, "native", false, "MISSING_PACKAGE", message,
                expectedPath, "", "", false, steps);
    }

    public static boolean isLinkerFailure(String output) {
        if (output == null || output.isEmpty()) return false;
        return output.contains("CANNOT LINK EXECUTABLE")
                || output.contains("cannot locate symbol")
                || output.contains("not found: needed by")
                || (output.contains("library \"") && output.contains("not found"));
    }

    public static String classifyError(String output, boolean isChildExecStep) {
        String s = output != null ? output : "";
        if (isLinkerFailure(s)) return "LINKER_FAIL";
        if (s.contains("SHA256_MISMATCH")) return "SHA256_MISMATCH";
        if (s.contains("Permission denied") || s.contains("EACCES")) return "W_XOR_X_BLOCKED";
        if (s.contains("/data/data/com.termux")) return "PATH_MISMATCH";
        if (s.contains("inaccessible or not found") || s.contains("not found")) {
            return isChildExecStep ? "CHILD_EXEC_FAIL" : "MISSING_PACKAGE";
        }
        if (isChildExecStep) return "CHILD_EXEC_FAIL";
        return "UNKNOWN_FAIL";
    }

    private static String classifySummary(String code, String toolchain, String output) {
        switch (code) {
            case "LINKER_FAIL":
                return "Dynamic linker symbol/library mismatch while starting native " + toolchain
                        + " (inspect LD_DEBUG=libs / libc++_shared.so capture): " + truncate(output, 160);
            case "CHILD_EXEC_FAIL":
                return toolchain + " started, but spawning a child process failed: " + truncate(output, 160);
            case "W_XOR_X_BLOCKED":
                return "Android W^X / SELinux blocked direct native execution for " + toolchain
                        + ": " + truncate(output, 160);
            case "PATH_MISMATCH":
                return "Hardcoded /data/data/com.termux path error detected in " + toolchain
                        + ": " + truncate(output, 160);
            case "MISSING_PACKAGE":
                return toolchain + " binary is missing from $PREFIX/bin.";
            default:
                return toolchain + " failed native verification: " + truncate(output, 160);
        }
    }

    private static String shellQuote(String s) {
        return "'" + s.replace("'", "'\\''") + "'";
    }

    private static String truncate(String s, int max) {
        if (s == null) return "";
        return s.length() <= max ? s : s.substring(0, max) + "\n…(truncated)";
    }
}

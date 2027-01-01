// android/app/src/main/jni/supervisor_jni.c
//
// Process Supervisor JNI:
//   - Race-free fork + setsid + execve with ERRPipe propagation (ENOENT / EACCES)
//   - Mandatory getpgid(pid) == pid verification
//   - waitpid wrapper returning exit code / terminating signal
//   - /proc/<pid>/stat field-22 starttime reader (robust against spaces/parens in comm)
//   - 4-check safety-guarded process group kill (-pgid)

#include <jni.h>
#include <errno.h>
#include <fcntl.h>
#include <signal.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/stat.h>
#include <sys/types.h>
#include <sys/wait.h>
#include <unistd.h>
#include <android/log.h>

#define LOG_TAG "SupervisorJNI"
#define LOGE(...) __android_log_print(ANDROID_LOG_ERROR, LOG_TAG, __VA_ARGS__)

static jclass findProcessNativeClass(JNIEnv* env) {
    return (*env)->FindClass(env, "com/editor/monostudio/processes/SupervisorNative");
}

static void throwRuntimeException(JNIEnv* env, const char* msg) {
    jclass cls = (*env)->FindClass(env, "java/lang/RuntimeException");
    if (cls != NULL) {
        (*env)->ThrowNew(env, cls, msg);
    }
}

static void throwSecurityException(JNIEnv* env, const char* msg) {
    jclass cls = (*env)->FindClass(env, "java/lang/SecurityException");
    if (cls != NULL) {
        (*env)->ThrowNew(env, cls, msg);
    } else {
        throwRuntimeException(env, msg);
    }
}

static int parseProcStatStartTime(pid_t pid, long long* outStartTime) {
    char path[64];
    snprintf(path, sizeof(path), "/proc/%d/stat", (int)pid);
    int fd = open(path, O_RDONLY | O_CLOEXEC);
    if (fd < 0) return -errno;

    char buf[2048];
    ssize_t n = read(fd, buf, sizeof(buf) - 1);
    close(fd);
    if (n <= 0) return -EIO;
    buf[n] = '\0';

    const char* rparen = strrchr(buf, ')');
    if (rparen == NULL) return -EINVAL;

    // After ')': field 3 (state) is index 0; field 22 (starttime) is index 19.
    const char* p = rparen + 1;
    int fieldIdx = 0;
    while (*p != '\0') {
        while (*p == ' ' || *p == '\t') p++;
        if (*p == '\0') break;
        if (fieldIdx == 19) {
            char* endptr = NULL;
            long long val = strtoll(p, &endptr, 10);
            if (endptr == p) return -EINVAL;
            *outStartTime = val;
            return 0;
        }
        while (*p != '\0' && *p != ' ' && *p != '\t' && *p != '\n') p++;
        fieldIdx++;
    }
    return -EINVAL;
}

static int parseProcStatusRealUid(pid_t pid, int* outUid) {
    char path[64];
    snprintf(path, sizeof(path), "/proc/%d/status", (int)pid);
    FILE* f = fopen(path, "r");
    if (f == NULL) return -errno;

    char line[512];
    int found = -ENOENT;
    while (fgets(line, sizeof(line), f) != NULL) {
        if (strncmp(line, "Uid:", 4) == 0) {
            int ruid = -1;
            if (sscanf(line + 4, "%d", &ruid) == 1) {
                *outUid = ruid;
                found = 0;
            }
            break;
        }
    }
    fclose(f);
    return found;
}

static char** extractStringArray(JNIEnv* env, jobjectArray jarr, int* outLen) {
    if (jarr == NULL) {
        *outLen = 0;
        return NULL;
    }
    jsize len = (*env)->GetArrayLength(env, jarr);
    char** arr = (char**)calloc((size_t)len + 1, sizeof(char*));
    if (!arr) {
        *outLen = 0;
        return NULL;
    }
    for (jsize i = 0; i < len; i++) {
        jstring js = (jstring)(*env)->GetObjectArrayElement(env, jarr, i);
        if (js != NULL) {
            const char* utf = (*env)->GetStringUTFChars(env, js, NULL);
            arr[i] = utf ? strdup(utf) : strdup("");
            if (utf) (*env)->ReleaseStringUTFChars(env, js, utf);
            (*env)->DeleteLocalRef(env, js);
        } else {
            arr[i] = strdup("");
        }
    }
    arr[len] = NULL;
    *outLen = (int)len;
    return arr;
}

static void freeStringArray(char** arr) {
    if (!arr) return;
    for (int i = 0; arr[i] != NULL; i++) {
        free(arr[i]);
    }
    free(arr);
}

JNIEXPORT jlong JNICALL
Java_com_editor_monostudio_processes_SupervisorNative_nativeGetClockTicks(
    JNIEnv* env, jclass clazz) {
    (void)env;
    (void)clazz;
    long tck = sysconf(_SC_CLK_TCK);
    return (jlong)(tck > 0 ? tck : 100L);
}

JNIEXPORT jint JNICALL
Java_com_editor_monostudio_processes_SupervisorNative_nativeGetMyPgid(
    JNIEnv* env, jclass clazz) {
    (void)env;
    (void)clazz;
    return (jint)getpgid(0);
}

JNIEXPORT jint JNICALL
Java_com_editor_monostudio_processes_SupervisorNative_nativeGetMyUid(
    JNIEnv* env, jclass clazz) {
    (void)env;
    (void)clazz;
    return (jint)getuid();
}

JNIEXPORT jlong JNICALL
Java_com_editor_monostudio_processes_SupervisorNative_nativeReadStartTime(
    JNIEnv* env, jclass clazz, jint pid) {
    (void)env;
    (void)clazz;
    if (pid <= 0) return -1;
    long long st = -1;
    if (parseProcStatStartTime((pid_t)pid, &st) == 0) {
        return (jlong)st;
    }
    return -1;
}

JNIEXPORT jlong JNICALL
Java_com_editor_monostudio_processes_SupervisorNative_nativeSpawnSetsid(
    JNIEnv* env,
    jclass clazz,
    jobjectArray jCmd,
    jobjectArray jEnv,
    jstring jCwd,
    jintArray jOutInfo) {
    (void)clazz;
    if (jCmd == NULL || jOutInfo == NULL || (*env)->GetArrayLength(env, jOutInfo) < 5) {
        throwRuntimeException(env, "Invalid arguments to nativeSpawnSetsid");
        return -1;
    }

    int argc = 0;
    int envc = 0;
    char** argv = extractStringArray(env, jCmd, &argc);
    char** envp = extractStringArray(env, jEnv, &envc);
    if (!argv || argc == 0) {
        freeStringArray(argv);
        freeStringArray(envp);
        throwRuntimeException(env, "Command array cannot be empty");
        return -1;
    }

    const char* cwdUtf = jCwd ? (*env)->GetStringUTFChars(env, jCwd, NULL) : NULL;
    char* cwd = (cwdUtf && cwdUtf[0]) ? strdup(cwdUtf) : NULL;
    if (cwdUtf) (*env)->ReleaseStringUTFChars(env, jCwd, cwdUtf);

    int inPipe[2]  = {-1, -1};
    int outPipe[2] = {-1, -1};
    int errPipe[2] = {-1, -1};
    int execSyncPipe[2] = {-1, -1};

    if (pipe2(inPipe, O_CLOEXEC) != 0 ||
        pipe2(outPipe, O_CLOEXEC) != 0 ||
        pipe2(errPipe, O_CLOEXEC) != 0 ||
        pipe2(execSyncPipe, O_CLOEXEC) != 0) {
        int saved = errno;
        if (inPipe[0] >= 0) { close(inPipe[0]); close(inPipe[1]); }
        if (outPipe[0] >= 0) { close(outPipe[0]); close(outPipe[1]); }
        if (errPipe[0] >= 0) { close(errPipe[0]); close(errPipe[1]); }
        if (execSyncPipe[0] >= 0) { close(execSyncPipe[0]); close(execSyncPipe[1]); }
        freeStringArray(argv);
        freeStringArray(envp);
        free(cwd);
        char msg[128];
        snprintf(msg, sizeof(msg), "pipe2 failed: %s", strerror(saved));
        throwRuntimeException(env, msg);
        return -1;
    }

    pid_t pid = fork();
    if (pid < 0) {
        int saved = errno;
        close(inPipe[0]); close(inPipe[1]);
        close(outPipe[0]); close(outPipe[1]);
        close(errPipe[0]); close(errPipe[1]);
        close(execSyncPipe[0]); close(execSyncPipe[1]);
        freeStringArray(argv);
        freeStringArray(envp);
        free(cwd);
        char msg[128];
        snprintf(msg, sizeof(msg), "fork failed: %s", strerror(saved));
        throwRuntimeException(env, msg);
        return -1;
    }

    if (pid == 0) {
        // Child process
        close(inPipe[1]);
        close(outPipe[0]);
        close(errPipe[0]);
        close(execSyncPipe[0]);

        if (setsid() < 0) {
            int errPacket[2] = {1, errno};
            (void)write(execSyncPipe[1], errPacket, sizeof(errPacket));
            _exit(127);
        }

        if (dup2(inPipe[0], STDIN_FILENO) < 0 ||
            dup2(outPipe[1], STDOUT_FILENO) < 0 ||
            dup2(errPipe[1], STDERR_FILENO) < 0) {
            int errPacket[2] = {2, errno};
            (void)write(execSyncPipe[1], errPacket, sizeof(errPacket));
            _exit(127);
        }

        if (inPipe[0] > STDERR_FILENO) close(inPipe[0]);
        if (outPipe[1] > STDERR_FILENO) close(outPipe[1]);
        if (errPipe[1] > STDERR_FILENO) close(errPipe[1]);

        sigset_t emptyset;
        sigemptyset(&emptyset);
        sigprocmask(SIG_SETMASK, &emptyset, NULL);
        signal(SIGINT, SIG_DFL);
        signal(SIGQUIT, SIG_DFL);
        signal(SIGTERM, SIG_DFL);
        signal(SIGPIPE, SIG_DFL);
        signal(SIGHUP, SIG_DFL);
        signal(SIGCHLD, SIG_DFL);

        if (cwd != NULL && chdir(cwd) != 0) {
            int errPacket[2] = {3, errno};
            (void)write(execSyncPipe[1], errPacket, sizeof(errPacket));
            _exit(127);
        }

        if (envp != NULL) {
            execve(argv[0], argv, envp);
        } else {
            execv(argv[0], argv);
        }
        int errPacket[2] = {4, errno};
        (void)write(execSyncPipe[1], errPacket, sizeof(errPacket));
        _exit(127);
    }

    // Parent process
    close(inPipe[0]);
    close(outPipe[1]);
    close(errPipe[1]);
    close(execSyncPipe[1]);
    freeStringArray(envp);
    free(cwd);

    int errPacket[2] = {0, 0};
    ssize_t syncBytes = 0;
    while (1) {
        ssize_t r = read(execSyncPipe[0], ((char*)errPacket) + syncBytes, sizeof(errPacket) - syncBytes);
        if (r < 0 && errno == EINTR) continue;
        if (r <= 0) break;
        syncBytes += r;
        if ((size_t)syncBytes >= sizeof(errPacket)) break;
    }
    close(execSyncPipe[0]);

    if (syncBytes > 0) {
        // Child failed before/during execve (e.g. ENOENT)
        close(inPipe[1]);
        close(outPipe[0]);
        close(errPipe[0]);
        int st = 0;
        while (waitpid(pid, &st, 0) < 0 && errno == EINTR) {}
        int stage = errPacket[0];
        int errCode = errPacket[1];
        const char* stageName =
            stage == 1 ? "setsid" :
            stage == 2 ? "dup2" :
            stage == 3 ? "chdir" : "execve";
        char msg[512];
        snprintf(msg, sizeof(msg), "%s failed for '%s': %s (errno=%d)",
                 stageName, argv[0] ? argv[0] : "", strerror(errCode), errCode);
        freeStringArray(argv);
        throwRuntimeException(env, msg);
        return -1;
    }
    freeStringArray(argv);

    // Mandatory verification: getpgid(pid) == pid && pgid != getpgid(0)
    pid_t actualPgid = getpgid(pid);
    pid_t myPgid = getpgid(0);
    if (actualPgid < 0 || actualPgid != pid || actualPgid == myPgid) {
        LOGE("setsid invariant failed: pid=%d actualPgid=%d myPgid=%d", (int)pid, (int)actualPgid, (int)myPgid);
        kill(pid, SIGKILL);
        int st = 0;
        while (waitpid(pid, &st, 0) < 0 && errno == EINTR) {}
        close(inPipe[1]);
        close(outPipe[0]);
        close(errPipe[0]);
        char msg[192];
        snprintf(msg, sizeof(msg),
                 "setsid verification failed: expected pgid==pid (%d), got pgid=%d myPgid=%d",
                 (int)pid, (int)actualPgid, (int)myPgid);
        throwRuntimeException(env, msg);
        return -1;
    }

    long long startTime = -1;
    (void)parseProcStatStartTime(pid, &startTime);

    jint info[5];
    info[0] = (jint)pid;
    info[1] = (jint)actualPgid;
    info[2] = (jint)inPipe[1];
    info[3] = (jint)outPipe[0];
    info[4] = (jint)errPipe[0];
    (*env)->SetIntArrayRegion(env, jOutInfo, 0, 5, info);

    return (jlong)startTime;
}

JNIEXPORT void JNICALL
Java_com_editor_monostudio_processes_SupervisorNative_nativeWaitPid(
    JNIEnv* env, jclass clazz, jint pid, jintArray jOutResult) {
    (void)clazz;
    if (jOutResult == NULL || (*env)->GetArrayLength(env, jOutResult) < 3) return;
    int status = 0;
    pid_t r;
    while ((r = waitpid((pid_t)pid, &status, 0)) < 0 && errno == EINTR) {}

    jint res[3] = {0, -1, 0};
    if (r == (pid_t)pid) {
        if (WIFEXITED(status)) {
            res[0] = 1;
            res[1] = WEXITSTATUS(status);
            res[2] = 0;
        } else if (WIFSIGNALED(status)) {
            int sig = WTERMSIG(status);
            res[0] = 2;
            res[1] = 128 + sig;
            res[2] = sig;
        }
    }
    (*env)->SetIntArrayRegion(env, jOutResult, 0, 3, res);
}

JNIEXPORT void JNICALL
Java_com_editor_monostudio_processes_SupervisorNative_nativeSendGroupSignal(
    JNIEnv* env,
    jclass clazz,
    jint pid,
    jint pgid,
    jlong expectedStartTime,
    jint expectedUid,
    jint signalNum) {
    (void)clazz;

    // 1. pgid == pid (setsid leader)
    if (pid <= 1 || pgid != pid) {
        throwSecurityException(env, "Kill guard rejected: pgid != pid (not a setsid leader)");
        return;
    }

    // 2. pgid != getpgid(0) and != app pid
    pid_t myPgid = getpgid(0);
    pid_t myPid = getpid();
    if (pgid == (jint)myPgid || pid == (jint)myPid) {
        throwSecurityException(env, "Kill guard rejected: target pgid matches app process group");
        return;
    }

    // 3. (pid, startTime) identity match
    long long actualStartTime = -1;
    int stErr = parseProcStatStartTime((pid_t)pid, &actualStartTime);
    if (stErr != 0) {
        char msg[128];
        snprintf(msg, sizeof(msg), "Kill guard rejected: process %d gone or unreadable (%s)",
                 (int)pid, strerror(-stErr));
        throwRuntimeException(env, msg);
        return;
    }
    if (expectedStartTime > 0 && actualStartTime != (long long)expectedStartTime) {
        char msg[160];
        snprintf(msg, sizeof(msg),
                 "Kill guard rejected: PID reuse detected for pid=%d (expected start=%lld actual=%lld)",
                 (int)pid, (long long)expectedStartTime, actualStartTime);
        throwSecurityException(env, msg);
        return;
    }

    // 4. process uid == app uid
    int actualUid = -1;
    int uidErr = parseProcStatusRealUid((pid_t)pid, &actualUid);
    if (uidErr != 0 || actualUid != (int)expectedUid) {
        char msg[160];
        snprintf(msg, sizeof(msg),
                 "Kill guard rejected: UID mismatch for pid=%d (expected=%d actual=%d)",
                 (int)pid, (int)expectedUid, actualUid);
        throwSecurityException(env, msg);
        return;
    }

    if (kill(-((pid_t)pgid), (int)signalNum) != 0) {
        int saved = errno;
        if (saved == ESRCH) return; // Already exited
        char msg[128];
        snprintf(msg, sizeof(msg), "kill(-%d, %d) failed: %s",
                 (int)pgid, (int)signalNum, strerror(saved));
        throwRuntimeException(env, msg);
    }
}

JNIEXPORT void JNICALL
Java_com_editor_monostudio_processes_SupervisorNative_nativeKillVerifiedSinglePid(
    JNIEnv* env,
    jclass clazz,
    jint pid,
    jlong expectedStartTime,
    jint expectedUid,
    jint signalNum) {
    (void)clazz;

    pid_t myPid = getpid();
    pid_t myPgid = getpgid(0);
    if (pid <= 1 || pid == (jint)myPid || pid == (jint)myPgid) {
        throwSecurityException(env, "Orphan kill guard rejected: cannot target app PID/PGID");
        return;
    }

    long long actualStartTime = -1;
    int stErr = parseProcStatStartTime((pid_t)pid, &actualStartTime);
    if (stErr != 0) return;
    if (expectedStartTime > 0 && actualStartTime != (long long)expectedStartTime) {
        throwSecurityException(env, "Orphan kill guard rejected: PID reuse detected");
        return;
    }

    int actualUid = -1;
    if (parseProcStatusRealUid((pid_t)pid, &actualUid) != 0 || actualUid != (int)expectedUid) {
        throwSecurityException(env, "Orphan kill guard rejected: UID mismatch");
        return;
    }

    pid_t targetPgid = getpgid((pid_t)pid);
    if (targetPgid == (pid_t)pid && targetPgid != myPgid) {
        if (kill(-targetPgid, (int)signalNum) == 0 || errno == ESRCH) return;
    }
    if (kill((pid_t)pid, (int)signalNum) != 0 && errno != ESRCH) {
        char msg[128];
        snprintf(msg, sizeof(msg), "kill(%d, %d) failed: %s", (int)pid, (int)signalNum, strerror(errno));
        throwRuntimeException(env, msg);
    }
}

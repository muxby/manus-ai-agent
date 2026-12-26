// Test-only metadata observer for exact disposable macOS ARM64 direct child.
// No activation, AX/TCC, screenshots, input, provider, signal or global process scan.
#import <AppKit/AppKit.h>
#import <CoreGraphics/CoreGraphics.h>
#import <Foundation/Foundation.h>
#include <libproc.h>
#include <sys/proc_info.h>
#include <sys/types.h>
#include <errno.h>
#include <limits.h>
#include <math.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>
#include <unistd.h>

typedef enum {
    RESULT_PASS, RESULT_NO_WINDOW_SERVER, RESULT_WINDOW_ABSENT, RESULT_WINDOW_AMBIGUOUS,
    RESULT_WINDOW_INVALID, RESULT_TITLE_UNAVAILABLE, RESULT_TITLE_MISMATCH,
    RESULT_PROCESS_UNVERIFIED, RESULT_REGISTRATION_UNVERIFIED, RESULT_OBSERVER_INVALID
} Result;
static const char *const labels[] = {
    "passed", "window-server-unavailable", "owned-window-absent", "owned-window-ambiguous",
    "owned-window-invalid", "owned-title-unavailable", "owned-title-mismatch",
    "owned-process-unverified", "owned-registration-unverified", "observer-unverified"
};

typedef struct { uint64_t seconds, micros; } Lifetime;
static BOOL same_lifetime(Lifetime a, Lifetime b) {
    return a.seconds == b.seconds && a.micros == b.micros;
}

static BOOL exact_path(NSURL *url, NSString *expected) {
    if (!url || !url.isFileURL) return NO;
    return [[[url URLByResolvingSymlinksInPath] URLByStandardizingPath].path isEqualToString:expected];
}

static BOOL process_identity(pid_t pid, pid_t parent, const char *exe, const char *home, Lifetime *result) {
    struct proc_bsdinfo info = {0};
    if (pid <= 1 || parent <= 1 || parent != getppid() ||
        getuid() != geteuid() || getgid() != getegid() ||
        proc_pidinfo(pid, PROC_PIDTBSDINFO, 0, &info, (int)sizeof(info)) != (int)sizeof(info) ||
        info.pbi_pid != (uint32_t)pid || info.pbi_ppid != (uint32_t)parent ||
        info.pbi_uid != getuid() || info.pbi_ruid != getuid() ||
        info.pbi_gid != getgid() || info.pbi_rgid != getgid() ||
        info.pbi_start_tvsec == 0 || info.pbi_start_tvusec >= 1000000) return NO;
    char path[PROC_PIDPATHINFO_MAXSIZE] = {0};
    int size = proc_pidpath(pid, path, (uint32_t)sizeof(path));
    if (size <= 0 || size >= (int)sizeof(path) || !memchr(path, 0, sizeof(path)) ||
        strcmp(path, exe) != 0) return NO;
    struct proc_vnodepathinfo vnode = {0};
    if (proc_pidinfo(pid, PROC_PIDVNODEPATHINFO, 0, &vnode, (int)sizeof(vnode)) != (int)sizeof(vnode) ||
        !memchr(vnode.pvi_cdir.vip_path, 0, sizeof(vnode.pvi_cdir.vip_path)) ||
        strcmp(vnode.pvi_cdir.vip_path, home) != 0) return NO;
    result->seconds = info.pbi_start_tvsec;
    result->micros = info.pbi_start_tvusec;
    return YES;
}

static BOOL is_dictionary(id value) {
    return value && CFGetTypeID((__bridge CFTypeRef)value) == CFDictionaryGetTypeID();
}
static BOOL integer_value(id value, int64_t *out) {
    if (!value || CFGetTypeID((__bridge CFTypeRef)value) != CFNumberGetTypeID()) return NO;
    CFNumberRef n = (__bridge CFNumberRef)value;
    return !CFNumberIsFloatType(n) && CFNumberGetValue(n, kCFNumberSInt64Type, out);
}
static BOOL real_value(id value, double *out) {
    if (!value || CFGetTypeID((__bridge CFTypeRef)value) != CFNumberGetTypeID()) return NO;
    return CFNumberGetValue((__bridge CFNumberRef)value, kCFNumberDoubleType, out) && isfinite(*out);
}
static BOOL on_screen(id value) {
    return value && CFGetTypeID((__bridge CFTypeRef)value) == CFBooleanGetTypeID() &&
        CFBooleanGetValue((__bridge CFBooleanRef)value);
}

// All records are accounted for. Read owner PID first; no title, bounds,
// window identifier or other metadata of a non-owned window is examined.
static Result classify_windows(NSArray *records, pid_t pid, uint32_t *windowID) {
    *windowID = 0;
    if (!records) return RESULT_NO_WINDOW_SERVER;
    if (records.count > 16384) return RESULT_WINDOW_INVALID;
    NSDictionary *normal = nil;
    for (id item in records) {
        if (!is_dictionary(item)) return RESULT_WINDOW_INVALID;
        NSDictionary *row = item;
        int64_t owner = 0;
        if (!integer_value(row[(__bridge NSString *)kCGWindowOwnerPID], &owner)) return RESULT_WINDOW_INVALID;
        if (owner != pid) continue;
        int64_t layer = 0;
        if (!integer_value(row[(__bridge NSString *)kCGWindowLayer], &layer)) return RESULT_WINDOW_INVALID;
        if (layer != 0) continue;
        if (normal) return RESULT_WINDOW_AMBIGUOUS;
        normal = row;
    }
    if (!normal) return RESULT_WINDOW_ABSENT;
    int64_t number = 0;
    double alpha = 0;
    CGRect bounds = CGRectZero;
    id rawBounds = normal[(__bridge NSString *)kCGWindowBounds];
    if (!integer_value(normal[(__bridge NSString *)kCGWindowNumber], &number) ||
        number <= 0 || number > UINT32_MAX ||
        !on_screen(normal[(__bridge NSString *)kCGWindowIsOnscreen]) ||
        !real_value(normal[(__bridge NSString *)kCGWindowAlpha], &alpha) || alpha <= 0 || alpha > 1 ||
        !is_dictionary(rawBounds) ||
        !CGRectMakeWithDictionaryRepresentation((__bridge CFDictionaryRef)rawBounds, &bounds) ||
        !isfinite(bounds.origin.x) || !isfinite(bounds.origin.y) ||
        !isfinite(bounds.size.width) || !isfinite(bounds.size.height) ||
        bounds.size.width < 300 || bounds.size.height < 200 ||
        bounds.size.width > 10000 || bounds.size.height > 10000) return RESULT_WINDOW_INVALID;
    // The title can be redacted by the OS. Never seek a permission or
    // screenshot in response; absence is an explicit unverified result.
    id title = normal[(__bridge NSString *)kCGWindowName];
    if (!title || ![title isKindOfClass:NSString.class] || [title length] == 0) return RESULT_TITLE_UNAVAILABLE;
    if (![title isEqualToString:@"Manus Agent"]) return RESULT_TITLE_MISMATCH;
    *windowID = (uint32_t)number;
    return RESULT_PASS;
}

static Result actual_window(pid_t pid, uint32_t *windowID) {
    CFArrayRef raw = CGWindowListCopyWindowInfo(kCGWindowListOptionOnScreenOnly |
                                                kCGWindowListExcludeDesktopElements, kCGNullWindowID);
    if (!raw) return RESULT_NO_WINDOW_SERVER;
    NSArray *records = CFBridgingRelease(raw);
    return classify_windows(records, pid, windowID);
}
static double monotonic_seconds(void) {
    struct timespec value = {0};
    if (clock_gettime(CLOCK_MONOTONIC, &value) != 0) return -1;
    return (double)value.tv_sec + (double)value.tv_nsec / 1e9;
}

static Result observe(pid_t pid) {
    pid_t parent = getppid();
    char cwd[PATH_MAX] = {0}, canonical[PATH_MAX] = {0};
    char exe[PATH_MAX] = {0}, home[PATH_MAX] = {0}, bundle[PATH_MAX] = {0};
    if (!getcwd(cwd, sizeof(cwd)) || !realpath(cwd, canonical) || strcmp(cwd, canonical) != 0 ||
        snprintf(bundle, sizeof(bundle), "%s/Manus.app", cwd) >= (int)sizeof(bundle) ||
        snprintf(exe, sizeof(exe), "%s/Contents/MacOS/manus-tauri", bundle) >= (int)sizeof(exe) ||
        snprintf(home, sizeof(home), "%s/home", cwd) >= (int)sizeof(home)) return RESULT_OBSERVER_INVALID;
    NSString *bundlePath = [NSString stringWithUTF8String:bundle];
    NSString *exePath = [NSString stringWithUTF8String:exe];
    if (!bundlePath || !exePath) return RESULT_OBSERVER_INVALID;
    Lifetime initial = {0}, current = {0};
    if (!process_identity(pid, parent, exe, home, &initial)) return RESULT_PROCESS_UNVERIFIED;
    double start = monotonic_seconds();
    if (start < 0) return RESULT_OBSERVER_INVALID;
    NSRunningApplication *owned = nil;
    Result last = RESULT_REGISTRATION_UNVERIFIED;
    uint32_t priorWindow = 0;
    unsigned observations = 0;
    double priorObservationTime = -1;
    for (unsigned attempt = 0; attempt < 160; ++attempt) {
        @autoreleasepool {
            double now = monotonic_seconds();
            if (now < start) return RESULT_OBSERVER_INVALID;
            if (now - start >= 40.0) break;
            if (!process_identity(pid, parent, exe, home, &current) || !same_lifetime(initial, current))
                return RESULT_PROCESS_UNVERIFIED;
            NSRunningApplication *app = [NSRunningApplication runningApplicationWithProcessIdentifier:pid];
            if (app) {
                if (app.processIdentifier != pid || app.terminated ||
                    ![app.bundleIdentifier isEqualToString:@"com.manus.app"] ||
                    !exact_path(app.bundleURL, bundlePath) || !exact_path(app.executableURL, exePath) ||
                    (owned && ![owned isEqual:app])) return RESULT_REGISTRATION_UNVERIFIED;
                if (!owned) owned = app;
            }
            // A lost registration after one was observed cannot be treated as
            // merely delayed startup or a replacement app.
            if (!app && owned) return RESULT_REGISTRATION_UNVERIFIED;
            if (!app || !app.finishedLaunching || app.hidden) {
                priorWindow = 0; observations = 0; priorObservationTime = -1; last = RESULT_REGISTRATION_UNVERIFIED;
            } else {
                uint32_t idNow = 0;
                last = actual_window(pid, &idNow);
                if (!process_identity(pid, parent, exe, home, &current) || !same_lifetime(initial, current))
                    return RESULT_PROCESS_UNVERIFIED;
                NSRunningApplication *again = [NSRunningApplication runningApplicationWithProcessIdentifier:pid];
                if (!again || ![owned isEqual:again] || again.processIdentifier != pid || again.terminated ||
                    !again.finishedLaunching || again.hidden || ![again.bundleIdentifier isEqualToString:@"com.manus.app"] ||
                    !exact_path(again.bundleURL, bundlePath) || !exact_path(again.executableURL, exePath))
                    return RESULT_REGISTRATION_UNVERIFIED;
                if (last == RESULT_PASS) {
                    double seen = monotonic_seconds();
                    if (seen < now) return RESULT_OBSERVER_INVALID;
                    if (priorWindow != idNow) {
                        observations = 1; priorWindow = idNow; priorObservationTime = seen;
                    } else if (seen - priorObservationTime >= 0.20) {
                        ++observations; priorObservationTime = seen;
                    }
                    if (observations == 3) return RESULT_PASS;
                } else {
                    priorWindow = 0; observations = 0; priorObservationTime = -1;
                }
            }
            [[NSRunLoop currentRunLoop] runUntilDate:[NSDate dateWithTimeIntervalSinceNow:0.05]];
            struct timespec pause = {0, 250000000};
            (void)nanosleep(&pause, NULL);
        }
    }
    // An isolated positive sample is not a stable three-observation witness.
    return last == RESULT_PASS ? RESULT_WINDOW_INVALID : last;
}

static int self_test(void) {
    NSMutableDictionary *ok = [@{
        (__bridge NSString *)kCGWindowOwnerPID:@123,
        (__bridge NSString *)kCGWindowLayer:@0,
        (__bridge NSString *)kCGWindowNumber:@987,
        (__bridge NSString *)kCGWindowIsOnscreen:@YES,
        (__bridge NSString *)kCGWindowAlpha:@1.0,
        (__bridge NSString *)kCGWindowBounds:(__bridge_transfer NSDictionary *)CGRectCreateDictionaryRepresentation(CGRectMake(0,0,1280,720)),
        (__bridge NSString *)kCGWindowName:@"Manus Agent"
    } mutableCopy];
    uint32_t wid = 0;
    NSDictionary *other = @{(__bridge NSString *)kCGWindowOwnerPID:@456};
    NSMutableDictionary *panel = [ok mutableCopy]; panel[(__bridge NSString *)kCGWindowLayer] = @8;
    NSMutableDictionary *wrong = [ok mutableCopy]; wrong[(__bridge NSString *)kCGWindowName] = @"not-owned-title";
    NSMutableDictionary *missing = [ok mutableCopy]; [missing removeObjectForKey:(__bridge NSString *)kCGWindowName];
    NSMutableDictionary *hidden = [ok mutableCopy]; hidden[(__bridge NSString *)kCGWindowIsOnscreen] = @NO;
    NSMutableDictionary *number = [ok mutableCopy]; number[(__bridge NSString *)kCGWindowNumber] = @0;
    NSMutableDictionary *transparent = [ok mutableCopy]; transparent[(__bridge NSString *)kCGWindowAlpha] = @0;
    BOOL pass = classify_windows(nil,123,&wid)==RESULT_NO_WINDOW_SERVER &&
        classify_windows(@[other,panel],123,&wid)==RESULT_WINDOW_ABSENT &&
        classify_windows(@[other,panel,ok],123,&wid)==RESULT_PASS && wid==987 &&
        classify_windows(@[ok,wrong],123,&wid)==RESULT_WINDOW_AMBIGUOUS &&
        classify_windows(@[missing],123,&wid)==RESULT_TITLE_UNAVAILABLE &&
        classify_windows(@[wrong],123,&wid)==RESULT_TITLE_MISMATCH &&
        classify_windows(@[hidden],123,&wid)==RESULT_WINDOW_INVALID &&
        classify_windows(@[number],123,&wid)==RESULT_WINDOW_INVALID &&
        classify_windows(@[transparent],123,&wid)==RESULT_WINDOW_INVALID &&
        classify_windows(@[@{}],123,&wid)==RESULT_WINDOW_INVALID &&
        same_lifetime((Lifetime){1,2},(Lifetime){1,2}) &&
        !same_lifetime((Lifetime){1,2},(Lifetime){1,3});
    puts(pass ? "self-test-passed" : "observer-unverified");
    return pass ? 0 : 1;
}

int main(int argc, char **argv) {
    @autoreleasepool {
#if !defined(__arm64__) && !defined(__aarch64__)
        (void)argc; (void)argv;
        puts("observer-unverified"); return 1;
#else
        if (argc == 2 && strcmp(argv[1], "--self-test") == 0) return self_test();
        if (argc != 2 || !argv[1][0] || strspn(argv[1], "0123456789") != strlen(argv[1])) {
            puts("observer-unverified"); return 1;
        }
        errno = 0;
        char *end = NULL;
        long value = strtol(argv[1], &end, 10);
        if (errno || !end || *end || value <= 1 || value > INT_MAX || value == getpid() || value == getppid()) {
            puts("observer-unverified"); return 1;
        }
        Result result = observe((pid_t)value);
        puts(labels[result]); return result == RESULT_PASS ? 0 : 1;
#endif
    }
}

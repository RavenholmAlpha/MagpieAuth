#import <Foundation/Foundation.h>
#import <LocalAuthentication/LocalAuthentication.h>
#include <stdint.h>

// Returns 1 if macOS LocalAuthentication (Touch ID / Apple Watch / Account Password) is available, 0 otherwise.
int32_t magpie_macos_auth_available(void) {
    @autoreleasepool {
        LAContext *context = [[LAContext alloc] init];
        NSError *error = nil;
        BOOL canEval = [context canEvaluatePolicy:LAPolicyDeviceOwnerAuthentication error:&error];
        return canEval ? 1 : 0;
    }
}

// Prompts native macOS LocalAuthentication (Touch ID / Apple Watch / fallback to account password).
// Returns:
//   1 = verified
//   0 = cancelled or denied by user
//  -1 = policy unavailable or system error
int32_t magpie_macos_verify_user(const char *reason_utf8) {
    @autoreleasepool {
        LAContext *context = [[LAContext alloc] init];
        NSError *evalError = nil;
        if (![context canEvaluatePolicy:LAPolicyDeviceOwnerAuthentication error:&evalError]) {
            return -1;
        }

        NSString *reason = reason_utf8 != NULL
            ? [NSString stringWithUTF8String:reason_utf8]
            : @"MagpieAuth requires your identity to unlock the secure vault.";
        if (reason == nil || [reason length] == 0) {
            reason = @"MagpieAuth requires your identity to unlock the secure vault.";
        }

        dispatch_semaphore_t sem = dispatch_semaphore_create(0);
        __block int32_t outcome = 0;

        [context evaluatePolicy:LAPolicyDeviceOwnerAuthentication
                localizedReason:reason
                          reply:^(BOOL success, NSError * _Nullable error) {
            if (success) {
                outcome = 1;
            } else if (error != nil) {
                switch (error.code) {
                    case LAErrorUserCancel:
                    case LAErrorSystemCancel:
                    case LAErrorAppCancel:
                    case LAErrorAuthenticationFailed:
                        outcome = 0;
                        break;
                    default:
                        outcome = -1;
                        break;
                }
            } else {
                outcome = 0;
            }
            dispatch_semaphore_signal(sem);
        }];

        dispatch_semaphore_wait(sem, DISPATCH_TIME_FOREVER);
        return outcome;
    }
}

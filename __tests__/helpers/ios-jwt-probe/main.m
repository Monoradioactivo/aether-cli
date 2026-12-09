#import <Foundation/Foundation.h>
#import "JWT.h"

static NSString *KeyValueFromPEM(NSString *publicKeyString)
{
    publicKeyString = [publicKeyString stringByReplacingOccurrencesOfString:@"-----BEGIN PUBLIC KEY-----\n" withString:@""];
    publicKeyString = [publicKeyString stringByReplacingOccurrencesOfString:@"-----END PUBLIC KEY-----" withString:@""];
    publicKeyString = [publicKeyString stringByReplacingOccurrencesOfString:@"\n" withString:@""];
    return publicKeyString;
}

static NSDictionary *VerifyAndDecodeJWT(NSString *jwt, NSString *publicKey, NSError **error)
{
    id <JWTAlgorithmDataHolderProtocol> verifyDataHolder = [JWTAlgorithmRSFamilyDataHolder new].keyExtractorType([JWTCryptoKeyExtractor publicKeyWithPEMBase64].type).algorithmName(@"RS256").secret(publicKey);
    JWTCodingBuilder *verifyBuilder = [JWTDecodingBuilder decodeMessage:jwt].addHolder(verifyDataHolder);
    JWTCodingResultType *verifyResult = verifyBuilder.result;
    if (verifyResult.successResult) {
        return verifyResult.successResult.payload;
    }
    *error = verifyResult.errorResult.error;
    return nil;
}

int main(int argc, const char *argv[])
{
    @autoreleasepool {
        NSString *dir = [NSString stringWithUTF8String:argv[1]];
        NSString *pem = [NSString stringWithContentsOfFile:[dir stringByAppendingPathComponent:@"rsa-public.pem"] encoding:NSUTF8StringEncoding error:nil];
        NSString *contentHash = [[NSString stringWithContentsOfFile:[dir stringByAppendingPathComponent:@"content-hash.txt"] encoding:NSUTF8StringEncoding error:nil] stringByTrimmingCharactersInSet:[NSCharacterSet whitespaceAndNewlineCharacterSet]];
        NSString *tsv = [NSString stringWithContentsOfFile:[dir stringByAppendingPathComponent:@"tokens.tsv"] encoding:NSUTF8StringEncoding error:nil];
        NSString *key = KeyValueFromPEM(pem);
        for (NSString *line in [tsv componentsSeparatedByString:@"\n"]) {
            NSRange tab = [line rangeOfString:@"\t"];
            if (tab.location == NSNotFound) continue;
            NSString *name = [line substringToIndex:tab.location];
            NSString *token = [line substringFromIndex:tab.location + 1];
            NSError *error = nil;
            NSDictionary *payload = VerifyAndDecodeJWT(token, key, &error);
            if (!payload) {
                printf("%s: REJECTED\n", name.UTF8String);
            } else if ([payload[@"contentHash"] isEqualToString:contentHash]) {
                printf("%s: ACCEPTED\n", name.UTF8String);
            } else {
                printf("%s: REJECTED\n", name.UTF8String);
            }
        }
    }
    return 0;
}

#import <React/RCTBridgeModule.h>
#import <React/RCTEventEmitter.h>

@interface RCT_EXTERN_MODULE (TinkerPaymentsNative, RCTEventEmitter)

RCT_EXTERN_METHOD(configure : (NSString *)publicKey baseUrl : (NSString *)baseUrl logLevel : (NSString *)logLevel applePayMerchantId : (NSString *)applePayMerchantId resolve : (
    RCTPromiseResolveBlock)resolve reject : (RCTPromiseRejectBlock)reject)
RCT_EXTERN_METHOD(logIn : (NSString *)customerToken resolve : (RCTPromiseResolveBlock)resolve reject : (RCTPromiseRejectBlock)reject)
RCT_EXTERN_METHOD(logInWithTokenProvider : (RCTPromiseResolveBlock)resolve reject : (RCTPromiseRejectBlock)reject)
RCT_EXTERN_METHOD(tokenProviderReply : (NSString *)requestId token : (NSString *)token error : (NSString *)error)
RCT_EXTERN_METHOD(logOut : (RCTPromiseResolveBlock)resolve reject : (RCTPromiseRejectBlock)reject)
RCT_EXTERN_METHOD(getCustomerInfo : (RCTPromiseResolveBlock)resolve reject : (RCTPromiseRejectBlock)reject)
RCT_EXTERN_METHOD(getEntitlement : (NSString *)identifier resolve : (RCTPromiseResolveBlock)resolve reject : (RCTPromiseRejectBlock)reject)
RCT_EXTERN_METHOD(isEntitled : (NSString *)identifier resolve : (RCTPromiseResolveBlock)resolve reject : (RCTPromiseRejectBlock)reject)
RCT_EXTERN_METHOD(getOfferings : (RCTPromiseResolveBlock)resolve reject : (RCTPromiseRejectBlock)reject)
RCT_EXTERN_METHOD(setAttributes : (NSDictionary *)attributes resolve : (RCTPromiseResolveBlock)resolve reject : (RCTPromiseRejectBlock)reject)
RCT_EXTERN_METHOD(purchase : (NSDictionary *)package replacing : (NSDictionary *)replacing replacementMode : (NSString *)replacementMode resolve : (
    RCTPromiseResolveBlock)resolve reject : (RCTPromiseRejectBlock)reject)
RCT_EXTERN_METHOD(restorePurchases : (RCTPromiseResolveBlock)resolve reject : (RCTPromiseRejectBlock)reject)
RCT_EXTERN_METHOD(getPaymentMethods : (NSString *)currency country : (NSString *)country resolve : (RCTPromiseResolveBlock)resolve reject : (
    RCTPromiseRejectBlock)reject)
RCT_EXTERN_METHOD(pay : (NSDictionary *)target method : (NSDictionary *)method details : (NSDictionary *)details resolve : (
    RCTPromiseResolveBlock)resolve reject : (RCTPromiseRejectBlock)reject)
RCT_EXTERN_METHOD(cancelSubscription : (NSString *)id resolve : (RCTPromiseResolveBlock)resolve reject : (RCTPromiseRejectBlock)reject)
RCT_EXTERN_METHOD(presentPaywall : (NSString *)offering resolve : (RCTPromiseResolveBlock)resolve reject : (RCTPromiseRejectBlock)reject)
RCT_EXTERN_METHOD(showManageSubscriptions : (NSDictionary *)package resolve : (RCTPromiseResolveBlock)resolve reject : (RCTPromiseRejectBlock)reject)

@end

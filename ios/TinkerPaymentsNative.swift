import Foundation
import React
import UIKit
import TinkerPayments

private struct BridgeError: Error {
    let code: String
    let message: String
}

@objc(TinkerPaymentsNative)
final class TinkerPaymentsNative: RCTEventEmitter, @unchecked Sendable {
    private let lock = NSLock()
    private var tokenWaiters: [String: CheckedContinuation<String, Error>] = [:]
    private var observer: Task<Void, Never>?

    override static func requiresMainQueueSetup() -> Bool { false }

    override func supportedEvents() -> [String]! { ["tinkerCustomerInfo", "tinkerTokenRequest"] }

    override func startObserving() {
        observer = Task { [weak self] in
            for await info in Tinker.shared.customerInfoUpdates {
                guard let self, let body = try? Self.json(info) else { continue }
                self.sendEvent(withName: "tinkerCustomerInfo", body: body)
            }
        }
    }

    override func stopObserving() {
        observer?.cancel()
        observer = nil
    }

    @objc func configure(_ publicKey: String, baseUrl: String?, logLevel: String?, applePayMerchantId: String?, resolve: @escaping RCTPromiseResolveBlock, reject: @escaping RCTPromiseRejectBlock) {
        let level: LogLevel
        switch logLevel {
        case "off": level = .off
        case "error": level = .error
        case "debug": level = .debug
        default: level = .automatic
        }
        Tinker.configure(publicKey: publicKey, baseURL: baseUrl.flatMap(URL.init(string:)), logLevel: level, applePayMerchantID: applePayMerchantId)
        resolve(nil)
    }

    @objc func logIn(_ customerToken: String, resolve: @escaping RCTPromiseResolveBlock, reject: @escaping RCTPromiseRejectBlock) {
        run(resolve, reject) { try Self.json(await Tinker.shared.logIn(customerToken: customerToken)) }
    }

    @objc func logInWithTokenProvider(_ resolve: @escaping RCTPromiseResolveBlock, reject: @escaping RCTPromiseRejectBlock) {
        run(resolve, reject) {
            try Self.json(await Tinker.shared.logIn(tokenProvider: { [weak self] in
                guard let self else { throw BridgeError(code: "TOKEN_PROVIDER_ERROR", message: "React Native was reloaded.") }
                return try await self.requestToken()
            }))
        }
    }

    @objc func tokenProviderReply(_ requestId: String, token: String?, error: String?) {
        let waiter = lock.withLock { tokenWaiters.removeValue(forKey: requestId) }
        if let token {
            waiter?.resume(returning: token)
        } else {
            waiter?.resume(throwing: BridgeError(code: "TOKEN_PROVIDER_ERROR", message: error ?? "The token provider failed"))
        }
    }

    @objc func logOut(_ resolve: @escaping RCTPromiseResolveBlock, reject: @escaping RCTPromiseRejectBlock) {
        run(resolve, reject) {
            try await Tinker.shared.logOut()
            return nil
        }
    }

    @objc func getCustomerInfo(_ resolve: @escaping RCTPromiseResolveBlock, reject: @escaping RCTPromiseRejectBlock) {
        run(resolve, reject) { try Self.json(await Tinker.shared.customerInfo()) }
    }

    @objc func getEntitlement(_ identifier: String, resolve: @escaping RCTPromiseResolveBlock, reject: @escaping RCTPromiseRejectBlock) {
        run(resolve, reject) { try Self.json(await Tinker.shared.entitlement(identifier)) }
    }

    @objc func isEntitled(_ identifier: String, resolve: @escaping RCTPromiseResolveBlock, reject: @escaping RCTPromiseRejectBlock) {
        run(resolve, reject) { try await Tinker.shared.isEntitled(identifier) }
    }

    @objc func getOfferings(_ resolve: @escaping RCTPromiseResolveBlock, reject: @escaping RCTPromiseRejectBlock) {
        run(resolve, reject) { try Self.json(await Tinker.shared.offerings()) }
    }

    @objc func setAttributes(_ attributes: NSDictionary, resolve: @escaping RCTPromiseResolveBlock, reject: @escaping RCTPromiseRejectBlock) {
        run(resolve, reject) {
            var values: [String: String?] = [:]
            for case let (key as String, value) in attributes {
                guard value is String || value is NSNull else {
                    throw BridgeError(code: "INVALID_ARGUMENT", message: "Attribute '\(key)' must be a string or null (null deletes it)")
                }
                values[key] = value as? String
            }
            return try Self.json(await Tinker.shared.setAttributes(values))
        }
    }

    @objc func purchase(_ package: NSDictionary, replacing: NSDictionary?, replacementMode: String?, resolve: @escaping RCTPromiseResolveBlock, reject: @escaping RCTPromiseRejectBlock) {
        run(resolve, reject) {
            switch try await Tinker.shared.purchase(try await self.package(package)) {
            case .success(let info): return ["type": "success", "customerInfo": try Self.json(info)] as [String: Any]
            case .userCancelled: return ["type": "userCancelled"]
            case .pending: return ["type": "pending"]
            }
        }
    }

    @objc func restorePurchases(_ resolve: @escaping RCTPromiseResolveBlock, reject: @escaping RCTPromiseRejectBlock) {
        run(resolve, reject) { try Self.json(await Tinker.shared.restorePurchases()) }
    }

    @objc func getPaymentMethods(_ currency: String?, country: String?, resolve: @escaping RCTPromiseResolveBlock, reject: @escaping RCTPromiseRejectBlock) {
        run(resolve, reject) { try Self.json(await Tinker.shared.paymentMethods(currency: currency, country: country)) }
    }

    @objc func pay(_ target: NSDictionary, method: NSDictionary, details: NSDictionary, resolve: @escaping RCTPromiseResolveBlock, reject: @escaping RCTPromiseRejectBlock) {
        run(resolve, reject) {
            let method = try TinkerJSON.decoder.decode(PaymentMethod.self, from: JSONSerialization.data(withJSONObject: method))
            let details = PaymentDetails(
                phone: details["phone"] as? String, email: details["email"] as? String,
                name: details["name"] as? String, country: details["country"] as? String)
            if method.completes != "await_customer" { try await Self.requireWindow() }
            let result: PaymentResult
            if let productId = target["productId"] as? String {
                result = try await Tinker.shared.pay(productID: productId, method: method, details: details)
            } else {
                result = try await Tinker.shared.pay(try await self.package(target["package"] as? NSDictionary), method: method, details: details)
            }
            switch result {
            case .success(let info): return ["type": "success", "customerInfo": try Self.json(info)] as [String: Any]
            case .pending(let paymentID): return ["type": "pending", "paymentId": paymentID]
            case .cancelled: return ["type": "cancelled"]
            case .failed(let status): return ["type": "failed", "status": status]
            }
        }
    }

    @objc func cancelSubscription(_ id: String, resolve: @escaping RCTPromiseResolveBlock, reject: @escaping RCTPromiseRejectBlock) {
        run(resolve, reject) { try Self.json(await Tinker.shared.cancelSubscription(id: id)) }
    }

    @objc func showManageSubscriptions(_ package: NSDictionary?, resolve: @escaping RCTPromiseResolveBlock, reject: @escaping RCTPromiseRejectBlock) {
        Task { @MainActor in
            do {
                try await Tinker.shared.showManageSubscriptions()
                resolve(nil)
            } catch {
                Self.fail(error, reject)
            }
        }
    }

    @objc func presentPaywall(_ offering: String?, resolve: @escaping RCTPromiseResolveBlock, reject: @escaping RCTPromiseRejectBlock) {
        run(resolve, reject) {
            try await Self.requireWindow()
            switch try await Tinker.shared.presentPaywall(offering: offering) {
            case .purchased(let info): return ["type": "purchased", "customerInfo": try Self.json(info)] as [String: Any]
            case .restored(let info): return ["type": "restored", "customerInfo": try Self.json(info)]
            case .dismissed: return ["type": "dismissed"]
            }
        }
    }

    private func requestToken() async throws -> String {
        let id = UUID().uuidString
        return try await withCheckedThrowingContinuation { continuation in
            lock.withLock { tokenWaiters[id] = continuation }
            sendEvent(withName: "tinkerTokenRequest", body: ["id": id])
            DispatchQueue.global().asyncAfter(deadline: .now() + 30) {
                self.tokenProviderReply(id, token: nil, error: "The token provider did not answer in 30 seconds.")
            }
        }
    }

    private func package(_ reference: NSDictionary?) async throws -> Package {
        let offering = reference?["offeringIdentifier"] as? String ?? ""
        let identifier = reference?["identifier"] as? String ?? ""
        guard let package = try await Tinker.shared.package(offering: offering, identifier: identifier) else {
            throw BridgeError(code: "PACKAGE_NOT_FOUND", message: "Package \(identifier) was not found in offering \(offering). Pass a package from getOfferings().")
        }
        return package
    }

    private func run(_ resolve: @escaping RCTPromiseResolveBlock, _ reject: @escaping RCTPromiseRejectBlock, _ work: @escaping () async throws -> Any?) {
        Task {
            do {
                resolve(try await work())
            } catch {
                Self.fail(error, reject)
            }
        }
    }

    @MainActor private static func requireWindow() throws {
        let hasKeyWindow = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
            .flatMap(\.windows).contains { $0.isKeyWindow }
        guard hasKeyWindow else {
            throw BridgeError(code: "NO_ACTIVITY", message: "There is no foreground window to show this on. Call this while the app is in the foreground.")
        }
    }

    private static func json<T: Encodable>(_ value: T) throws -> Any {
        try JSONSerialization.jsonObject(with: TinkerJSON.encoder.encode(value), options: .fragmentsAllowed)
    }

    private static func fail(_ error: Error, _ reject: RCTPromiseRejectBlock) {
        var code = "TINKER_ERROR"
        var info: [String: Any] = [:]
        switch error {
        case let error as BridgeError:
            code = error.code
        case let error as TinkerError:
            switch error {
            case .notConfigured: code = "NOT_CONFIGURED"
            case .network: code = "NETWORK"
            case .api(let apiCode, _, let status, let requestID, let retryAfter):
                code = "API"
                info["status"] = status
                info["apiCode"] = apiCode
                info["requestId"] = requestID
                info["retryAfter"] = retryAfter.map { String(Int($0.rounded(.up))) }
            case .productUnavailable(let productID, let package):
                code = "PRODUCT_UNAVAILABLE"
                info["productId"] = productID
                info["package"] = package
            case .unverifiedTransaction: code = "UNVERIFIED_TRANSACTION"
            case .store: code = "BILLING_UNAVAILABLE"
            case .loginRequired: code = "LOGIN_REQUIRED"
            case .useStoreBilling: code = "USE_STORE_BILLING"
            case .walletNotSupported: code = "WALLET_NOT_SUPPORTED"
            }
        default:
            break
        }
        let message = (error as? BridgeError)?.message ?? error.localizedDescription
        reject(code, message, NSError(domain: "TinkerPayments", code: 0, userInfo: info))
    }
}

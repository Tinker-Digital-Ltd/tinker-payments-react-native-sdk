import Foundation
import React
import StoreKit
import TinkerPayments

private struct BridgeError: Error {
    let code: String
    let message: String
}

@objc(TinkerPaymentsNative)
final class TinkerPaymentsNative: RCTEventEmitter, @unchecked Sendable {
    private let lock = NSLock()
    private var packages: [String: Package] = [:]
    private var tokenWaiters: [String: CheckedContinuation<String, Error>] = [:]
    private var observer: Task<Void, Never>?

    override static func requiresMainQueueSetup() -> Bool { false }

    override func supportedEvents() -> [String]! { ["tinkerCustomerInfo", "tinkerTokenRequest"] }

    override func startObserving() {
        observer = Task { [weak self] in
            for await info in Tinker.shared.customerInfoUpdates {
                guard let self, let body = try? Self.customerInfo(info) else { continue }
                self.sendEvent(withName: "tinkerCustomerInfo", body: body)
            }
        }
    }

    override func stopObserving() {
        observer?.cancel()
        observer = nil
    }

    @objc func configure(_ publicKey: String, baseUrl: String?, logLevel: String?, resolve: @escaping RCTPromiseResolveBlock, reject: @escaping RCTPromiseRejectBlock) {
        let level: LogLevel
        switch logLevel {
        case "off": level = .off
        case "error": level = .error
        case "debug": level = .debug
        default: level = .automatic
        }
        Tinker.configure(publicKey: publicKey, baseURL: baseUrl.flatMap(URL.init(string:)), logLevel: level)
        resolve(nil)
    }

    @objc func logIn(_ customerToken: String, resolve: @escaping RCTPromiseResolveBlock, reject: @escaping RCTPromiseRejectBlock) {
        run(resolve, reject) { try Self.customerInfo(await Tinker.shared.logIn(customerToken: customerToken)) }
    }

    @objc func logInWithTokenProvider(_ resolve: @escaping RCTPromiseResolveBlock, reject: @escaping RCTPromiseRejectBlock) {
        run(resolve, reject) {
            try Self.customerInfo(await Tinker.shared.logIn(tokenProvider: { try await self.requestToken() }))
        }
    }

    @objc func tokenProviderReply(_ requestId: String, token: String?, error: String?) {
        let waiter = lock.withLock { tokenWaiters.removeValue(forKey: requestId) }
        if let token {
            waiter?.resume(returning: token)
        } else {
            waiter?.resume(throwing: BridgeError(code: "ERROR", message: error ?? "The token provider failed"))
        }
    }

    @objc func logOut(_ resolve: @escaping RCTPromiseResolveBlock, reject: @escaping RCTPromiseRejectBlock) {
        run(resolve, reject) {
            await Tinker.shared.logOut()
            return nil
        }
    }

    @objc func getCustomerInfo(_ resolve: @escaping RCTPromiseResolveBlock, reject: @escaping RCTPromiseRejectBlock) {
        run(resolve, reject) { try Self.customerInfo(await Tinker.shared.customerInfo()) }
    }

    @objc func getEntitlement(_ identifier: String, resolve: @escaping RCTPromiseResolveBlock, reject: @escaping RCTPromiseRejectBlock) {
        run(resolve, reject) { try Self.json(await Tinker.shared.entitlement(identifier)) }
    }

    @objc func isEntitled(_ identifier: String, resolve: @escaping RCTPromiseResolveBlock, reject: @escaping RCTPromiseRejectBlock) {
        run(resolve, reject) { try await Tinker.shared.isEntitled(identifier) }
    }

    @objc func getOfferings(_ resolve: @escaping RCTPromiseResolveBlock, reject: @escaping RCTPromiseRejectBlock) {
        run(resolve, reject) {
            let offerings = try await Tinker.shared.offerings()
            let known = Dictionary(
                offerings.offerings.flatMap { $0.packages }.map { (Self.key($0.offeringIdentifier, $0.identifier), $0) },
                uniquingKeysWith: { _, last in last })
            self.lock.withLock { self.packages = known }
            return [
                "current_offering_identifier": offerings.currentOfferingIdentifier ?? NSNull(),
                "offerings": try offerings.offerings.map { offering in
                    [
                        "identifier": offering.identifier,
                        "display_name": offering.displayName,
                        "metadata": try offering.metadata.map { try Self.json($0) } ?? NSNull(),
                        "packages": try offering.packages.map { package in
                            [
                                "identifier": package.identifier,
                                "billing_period": package.billingPeriod ?? NSNull(),
                                "offering_identifier": package.offeringIdentifier,
                                "product": try Self.json(package.product),
                                "store_price": package.storeProduct?.displayPrice ?? NSNull(),
                                "is_available": package.isAvailable,
                            ] as [String: Any]
                        },
                    ] as [String: Any]
                },
                "experiment": offerings.experiment.map { ["id": $0.id, "variant": $0.variant] } ?? NSNull(),
            ] as [String: Any]
        }
    }

    @objc func setAttributes(_ attributes: NSDictionary, resolve: @escaping RCTPromiseResolveBlock, reject: @escaping RCTPromiseRejectBlock) {
        run(resolve, reject) {
            var values: [String: String?] = [:]
            for case let (key as String, value) in attributes { values[key] = value as? String }
            return try Self.customerInfo(await Tinker.shared.setAttributes(values))
        }
    }

    @objc func purchase(_ package: NSDictionary, replacing: NSDictionary?, replacementMode: String?, resolve: @escaping RCTPromiseResolveBlock, reject: @escaping RCTPromiseRejectBlock) {
        run(resolve, reject) {
            switch try await Tinker.shared.purchase(try self.package(package)) {
            case .success(let info): return ["type": "success", "customerInfo": try Self.customerInfo(info)] as [String: Any]
            case .userCancelled: return ["type": "userCancelled"]
            case .pending: return ["type": "pending"]
            }
        }
    }

    @objc func restorePurchases(_ resolve: @escaping RCTPromiseResolveBlock, reject: @escaping RCTPromiseRejectBlock) {
        run(resolve, reject) { try Self.customerInfo(await Tinker.shared.restorePurchases()) }
    }

    @objc func getPaymentMethods(_ currency: String?, country: String?, resolve: @escaping RCTPromiseResolveBlock, reject: @escaping RCTPromiseRejectBlock) {
        run(resolve, reject) {
            try await Tinker.shared.paymentMethods(currency: currency, country: country).map { method in
                [
                    "method": method.method,
                    "name": method.name,
                    "fields": method.fields.map { ["name": $0.name, "required": $0.required] as [String: Any] },
                    "completes": method.completes,
                ] as [String: Any]
            }
        }
    }

    @objc func pay(_ target: NSDictionary, method: NSDictionary, details: NSDictionary, resolve: @escaping RCTPromiseResolveBlock, reject: @escaping RCTPromiseRejectBlock) {
        run(resolve, reject) {
            let method = try JSONDecoder().decode(PaymentMethod.self, from: JSONSerialization.data(withJSONObject: method))
            let details = PaymentDetails(
                phone: details["phone"] as? String, email: details["email"] as? String,
                name: details["name"] as? String, country: details["country"] as? String)
            let result: PaymentResult
            if let productId = target["productId"] as? String {
                result = try await Tinker.shared.pay(productID: productId, method: method, details: details)
            } else {
                result = try await Tinker.shared.pay(try self.package(target["package"] as? NSDictionary), method: method, details: details)
            }
            switch result {
            case .success(let info): return ["type": "success", "customerInfo": try Self.customerInfo(info)] as [String: Any]
            case .pending(let paymentID): return ["type": "pending", "paymentId": paymentID]
            case .cancelled: return ["type": "cancelled"]
            case .failed(let status): return ["type": "failed", "status": status]
            }
        }
    }

    @objc func cancelSubscription(_ id: String, resolve: @escaping RCTPromiseResolveBlock, reject: @escaping RCTPromiseRejectBlock) {
        run(resolve, reject) { try Self.customerInfo(await Tinker.shared.cancelSubscription(id: id)) }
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

    private func requestToken() async throws -> String {
        let id = UUID().uuidString
        return try await withCheckedThrowingContinuation { continuation in
            lock.withLock { tokenWaiters[id] = continuation }
            sendEvent(withName: "tinkerTokenRequest", body: ["id": id])
        }
    }

    private func package(_ reference: NSDictionary?) throws -> Package {
        guard let offering = reference?["offeringIdentifier"] as? String, let identifier = reference?["identifier"] as? String else {
            throw BridgeError(code: "UNKNOWN_PACKAGE", message: "Pass a package from getOfferings().")
        }
        guard let package = lock.withLock({ packages[Self.key(offering, identifier)] }) else {
            throw BridgeError(code: "UNKNOWN_PACKAGE", message: "Package \(identifier) is not known. Call getOfferings() first and pass one of its packages.")
        }
        return package
    }

    private static func key(_ offering: String, _ identifier: String) -> String { offering + "/" + identifier }

    private func run(_ resolve: @escaping RCTPromiseResolveBlock, _ reject: @escaping RCTPromiseRejectBlock, _ work: @escaping () async throws -> Any?) {
        Task {
            do {
                resolve(try await work())
            } catch {
                Self.fail(error, reject)
            }
        }
    }

    private static func json<T: Encodable>(_ value: T) throws -> Any {
        let encoder = JSONEncoder()
        encoder.dateEncodingStrategy = .iso8601
        return try JSONSerialization.jsonObject(with: encoder.encode(value), options: .fragmentsAllowed)
    }

    private static func customerInfo(_ info: CustomerInfo) throws -> [String: Any] {
        var object = try json(info) as? [String: Any] ?? [:]
        object["management_url"] = NSNull()
        return object
    }

    private static func fail(_ error: Error, _ reject: RCTPromiseRejectBlock) {
        var code = "ERROR"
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
                info["retryAfter"] = retryAfter.map { String(Int($0)) }
            case .productUnavailable(let productID, let package):
                code = "PRODUCT_UNAVAILABLE"
                info["productId"] = productID
                info["package"] = package
            case .unverifiedTransaction: code = "UNVERIFIED_TRANSACTION"
            case .store: code = "STORE"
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

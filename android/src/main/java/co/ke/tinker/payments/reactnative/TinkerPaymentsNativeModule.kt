package co.ke.tinker.payments.reactnative

import co.ke.tinker.payments.android.ApiError
import co.ke.tinker.payments.android.BillingUnavailableError
import co.ke.tinker.payments.android.CustomerInfo
import co.ke.tinker.payments.android.EntitlementStatus
import co.ke.tinker.payments.android.LogLevel
import co.ke.tinker.payments.android.LoginRequiredError
import co.ke.tinker.payments.android.NetworkError
import co.ke.tinker.payments.android.NotConfiguredError
import co.ke.tinker.payments.android.NothingToReplaceError
import co.ke.tinker.payments.android.Package
import co.ke.tinker.payments.android.PaymentDetails
import co.ke.tinker.payments.android.PaymentField
import co.ke.tinker.payments.android.PaymentMethod
import co.ke.tinker.payments.android.PaymentResult
import co.ke.tinker.payments.android.Product
import co.ke.tinker.payments.android.ProductUnavailableError
import co.ke.tinker.payments.android.PurchaseResult
import co.ke.tinker.payments.android.ReplacementMode
import co.ke.tinker.payments.android.Tinker
import co.ke.tinker.payments.android.UseStoreBillingError
import co.ke.tinker.payments.android.WalletNotSupportedError
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.bridge.ReadableMap
import com.facebook.react.modules.core.DeviceEventManagerModule
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch
import org.json.JSONArray
import org.json.JSONObject

private class BridgeError(val code: String, message: String) : Exception(message)

class TinkerPaymentsNativeModule(private val context: ReactApplicationContext) : ReactContextBaseJavaModule(context) {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    private val packages = ConcurrentHashMap<String, Package>()
    private val tokenWaiters = ConcurrentHashMap<String, CompletableDeferred<String>>()
    private var listeners = 0
    private var observer: Job? = null

    override fun getName() = "TinkerPaymentsNative"

    override fun invalidate() {
        scope.cancel()
        super.invalidate()
    }

    @ReactMethod
    fun addListener(eventName: String) {
        listeners++
        observe()
    }

    @ReactMethod
    fun removeListeners(count: Int) {
        listeners = maxOf(0, listeners - count)
        if (listeners == 0) {
            observer?.cancel()
            observer = null
        }
    }

    private fun observe() {
        if (listeners == 0 || observer?.isActive == true) return
        observer = scope.launch {
            try {
                Tinker.customerInfoUpdates.collect { emit("tinkerCustomerInfo", customerInfo(it)) }
            } catch (_: NotConfiguredError) {
            }
        }
    }

    private fun emit(event: String, body: Map<String, Any?>) {
        context.getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java).emit(event, Arguments.makeNativeMap(body))
    }

    @ReactMethod
    fun configure(publicKey: String, baseUrl: String?, logLevel: String?, promise: Promise) = respond(promise) {
        val level = when (logLevel) {
            "debug" -> LogLevel.DEBUG
            "off", "error" -> LogLevel.OFF
            else -> null
        }
        Tinker.configure(context, publicKey, baseUrl, level)
        observe()
        null
    }

    @ReactMethod
    fun logIn(customerToken: String, promise: Promise) = respond(promise) { customerInfo(Tinker.logIn(customerToken)) }

    @ReactMethod
    fun logInWithTokenProvider(promise: Promise) = respond(promise) { customerInfo(Tinker.logIn { requestToken() }) }

    @ReactMethod
    fun tokenProviderReply(requestId: String, token: String?, error: String?) {
        val waiter = tokenWaiters[requestId] ?: return
        if (token != null) waiter.complete(token) else waiter.completeExceptionally(BridgeError("ERROR", error ?: "The token provider failed"))
    }

    @ReactMethod
    fun logOut(promise: Promise) = respond(promise) {
        Tinker.logOut()
        null
    }

    @ReactMethod
    fun getCustomerInfo(promise: Promise) = respond(promise) { customerInfo(Tinker.customerInfo()) }

    @ReactMethod
    fun getEntitlement(identifier: String, promise: Promise) = respond(promise) { entitlement(Tinker.entitlement(identifier)) }

    @ReactMethod
    fun isEntitled(identifier: String, promise: Promise) = respond(promise) { Tinker.isEntitled(identifier) }

    @ReactMethod
    fun getOfferings(promise: Promise) = respond(promise) {
        val offerings = Tinker.offerings()
        val known = offerings.offerings.flatMap { it.packages }.associateBy { key(it.offeringIdentifier, it.identifier) }
        packages.clear()
        packages.putAll(known)
        mapOf(
            "current_offering_identifier" to offerings.currentOfferingIdentifier,
            "offerings" to offerings.offerings.map { offering ->
                mapOf(
                    "identifier" to offering.identifier,
                    "display_name" to offering.displayName,
                    "metadata" to offering.metadata?.let(::bridgeValue),
                    "packages" to offering.packages.map(::pkg),
                )
            },
            "experiment" to offerings.experiment?.let { mapOf("id" to it.id, "variant" to it.variant) },
        )
    }

    @ReactMethod
    fun setAttributes(attributes: ReadableMap, promise: Promise) = respond(promise) {
        val values = attributes.keySetIterator().let { keys -> generateSequence { if (keys.hasNextKey()) keys.nextKey() else null }.associateWith { attributes.text(it) } }
        customerInfo(Tinker.setAttributes(values))
    }

    @ReactMethod
    fun purchase(pkg: ReadableMap, replacing: ReadableMap?, replacementMode: String?, promise: Promise) = respond(promise) {
        val result = Tinker.purchase(
            activity(),
            known(pkg),
            replacing?.let(::known),
            replacementMode?.let { ReplacementMode.valueOf(it) } ?: ReplacementMode.WITH_TIME_PRORATION,
        )
        when (result) {
            is PurchaseResult.Success -> mapOf("type" to "success", "customerInfo" to customerInfo(result.customerInfo))
            PurchaseResult.UserCancelled -> mapOf("type" to "userCancelled")
            PurchaseResult.Pending -> mapOf("type" to "pending")
        }
    }

    @ReactMethod
    fun restorePurchases(promise: Promise) = respond(promise) { customerInfo(Tinker.restorePurchases()) }

    @ReactMethod
    fun getPaymentMethods(currency: String?, country: String?, promise: Promise) = respond(promise) {
        val code = currency ?: throw BridgeError("INVALID_ARGUMENT", "getPaymentMethods needs a currency on Android.")
        Tinker.paymentMethods(code, country).map { method ->
            mapOf(
                "method" to method.method,
                "name" to method.name,
                "fields" to method.fields.map { mapOf("name" to it.name, "required" to it.required) },
                "completes" to method.completes,
            )
        }
    }

    @ReactMethod
    fun pay(target: ReadableMap, method: ReadableMap, details: ReadableMap, promise: Promise) = respond(promise) {
        val paymentMethod = PaymentMethod(
            method.getString("method")!!,
            method.getString("name")!!,
            method.getArray("fields")!!.toArrayList().map { field ->
                val values = field as Map<*, *>
                PaymentField(values["name"] as String, values["required"] as Boolean)
            },
            method.getString("completes")!!,
        )
        val paymentDetails = PaymentDetails(details.text("phone"), details.text("email"), details.text("name"), details.text("country"))
        val productId = target.text("productId")
        val result = if (productId != null) {
            Tinker.pay(activity(), productId, paymentMethod, paymentDetails)
        } else {
            Tinker.pay(activity(), known(target.getMap("package")!!), paymentMethod, paymentDetails)
        }
        when (result) {
            is PaymentResult.Success -> mapOf("type" to "success", "customerInfo" to customerInfo(result.customerInfo))
            is PaymentResult.Pending -> mapOf("type" to "pending", "paymentId" to result.paymentId)
            PaymentResult.Cancelled -> mapOf("type" to "cancelled")
            is PaymentResult.Failed -> mapOf("type" to "failed", "status" to result.status)
        }
    }

    @ReactMethod
    fun cancelSubscription(id: String, promise: Promise) = respond(promise) { customerInfo(Tinker.cancelSubscription(id)) }

    @ReactMethod
    fun showManageSubscriptions(pkg: ReadableMap?, promise: Promise) = respond(promise) {
        Tinker.showManageSubscriptions(activity(), pkg?.let(::known))
        null
    }

    private suspend fun requestToken(): String {
        val id = UUID.randomUUID().toString()
        val waiter = CompletableDeferred<String>()
        tokenWaiters[id] = waiter
        try {
            emit("tinkerTokenRequest", mapOf("id" to id))
            return waiter.await()
        } finally {
            tokenWaiters.remove(id)
        }
    }

    private fun activity() = context.currentActivity ?: throw BridgeError("NO_ACTIVITY", "There is no foreground activity. Call this while the app is in the foreground.")

    private fun key(offering: String, identifier: String) = "$offering/$identifier"

    private fun known(reference: ReadableMap): Package {
        val offering = reference.text("offeringIdentifier")
        val identifier = reference.text("identifier")
        if (offering == null || identifier == null) throw BridgeError("UNKNOWN_PACKAGE", "Pass a package from getOfferings().")
        return packages[key(offering, identifier)]
            ?: throw BridgeError("UNKNOWN_PACKAGE", "Package $identifier is not known. Call getOfferings() first and pass one of its packages.")
    }

    private fun respond(promise: Promise, work: suspend () -> Any?) {
        scope.launch {
            try {
                when (val result = work()) {
                    is Map<*, *> -> promise.resolve(Arguments.makeNativeMap(result.entries.associate { it.key.toString() to it.value }))
                    is List<*> -> promise.resolve(Arguments.makeNativeArray(result))
                    else -> promise.resolve(result)
                }
            } catch (e: CancellationException) {
                throw e
            } catch (e: Throwable) {
                fail(promise, e)
            }
        }
    }

    private fun fail(promise: Promise, error: Throwable) {
        val info = Arguments.createMap()
        val code = when (error) {
            is NotConfiguredError -> "NOT_CONFIGURED"
            is NetworkError -> "NETWORK"
            is ApiError -> {
                info.putInt("status", error.httpStatus)
                error.code?.let { info.putString("apiCode", it) }
                error.requestId?.let { info.putString("requestId", it) }
                "API"
            }
            is BillingUnavailableError -> {
                info.putInt("responseCode", error.responseCode)
                "BILLING_UNAVAILABLE"
            }
            is ProductUnavailableError -> {
                info.putString("productId", error.productId)
                "PRODUCT_UNAVAILABLE"
            }
            is NothingToReplaceError -> "NOTHING_TO_REPLACE"
            is LoginRequiredError -> "LOGIN_REQUIRED"
            is UseStoreBillingError -> "USE_STORE_BILLING"
            is WalletNotSupportedError -> "WALLET_NOT_SUPPORTED"
            is BridgeError -> error.code
            is IllegalArgumentException -> "INVALID_ARGUMENT"
            else -> "ERROR"
        }
        promise.reject(code, error.message, info)
    }
}

private fun ReadableMap.text(name: String): String? = if (hasKey(name) && !isNull(name)) getString(name) else null

private fun bridgeValue(value: Any?): Any? = when (value) {
    is JSONObject -> value.keys().asSequence().associateWith { bridgeValue(value.opt(it)) }
    is JSONArray -> List(value.length()) { bridgeValue(value.opt(it)) }
    is Map<*, *> -> value.entries.associate { it.key.toString() to bridgeValue(it.value) }
    JSONObject.NULL -> null
    else -> value
}

private fun entitlement(e: EntitlementStatus) = mapOf(
    "identifier" to e.identifier,
    "is_active" to e.isActive,
    "will_renew" to e.willRenew,
    "period_type" to e.periodType,
    "store" to e.store,
    "product_identifier" to e.productIdentifier,
    "latest_purchase_date" to e.latestPurchaseDate,
    "original_purchase_date" to e.originalPurchaseDate,
    "expiration_date" to e.expirationDate,
    "grace_period_expiration_date" to e.gracePeriodExpirationDate,
    "unsubscribe_detected_at" to e.unsubscribeDetectedAt,
    "billing_issue_detected_at" to e.billingIssueDetectedAt,
    "is_sandbox" to e.isSandbox,
)

private fun customerInfo(info: CustomerInfo) = mapOf(
    "external_customer_id" to info.externalCustomerId,
    "aliases" to info.aliases,
    "first_seen" to info.firstSeen,
    "management_url" to info.managementUrl,
    "entitlements" to mapOf(
        "active" to info.entitlements.active.mapValues { entitlement(it.value) },
        "all" to info.entitlements.all.mapValues { entitlement(it.value) },
    ),
    "active_subscriptions" to info.activeSubscriptions,
    "all_purchased_product_identifiers" to info.allPurchasedProductIdentifiers,
    "latest_expiration_date" to info.latestExpirationDate,
    "non_subscription_transactions" to info.nonSubscriptionTransactions.map {
        mapOf(
            "id" to it.id,
            "product_identifier" to it.productIdentifier,
            "purchase_date" to it.purchaseDate,
            "store" to it.store,
            "is_sandbox" to it.isSandbox,
        )
    },
    "attributes" to bridgeValue(info.attributes),
    "app_account_token" to info.appAccountToken,
)

private fun product(p: Product) = mapOf(
    "id" to p.id,
    "type" to p.type,
    "name" to p.name,
    "price" to p.price,
    "currency" to p.currency,
    "access_period" to p.accessPeriod,
    "product_type" to p.productType,
    "store_product_ids" to p.storeProductIds,
    "is_active" to p.isActive,
    "created_at" to p.createdAt,
)

private fun pkg(p: Package) = mapOf(
    "identifier" to p.identifier,
    "billing_period" to p.billingPeriod,
    "offering_identifier" to p.offeringIdentifier,
    "product" to product(p.product),
    "store_price" to p.formattedPrice,
    "is_available" to p.isAvailable,
)

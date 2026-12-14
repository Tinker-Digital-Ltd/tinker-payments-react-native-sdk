package co.ke.tinker.payments.reactnative

import co.ke.tinker.payments.android.ApiError
import co.ke.tinker.payments.android.BillingUnavailableError
import co.ke.tinker.payments.android.LogLevel
import co.ke.tinker.payments.android.LoginRequiredError
import co.ke.tinker.payments.android.NetworkError
import co.ke.tinker.payments.android.NotConfiguredError
import co.ke.tinker.payments.android.NothingToReplaceError
import co.ke.tinker.payments.android.PaymentDetails
import co.ke.tinker.payments.android.PackageNotFoundError
import co.ke.tinker.payments.android.PaymentField
import co.ke.tinker.payments.android.PaymentMethod
import co.ke.tinker.payments.android.PaymentResult
import co.ke.tinker.payments.android.PaywallResult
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
import com.facebook.react.bridge.ReadableType
import com.facebook.react.modules.core.DeviceEventManagerModule
import java.lang.ref.WeakReference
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
import kotlinx.coroutines.withTimeoutOrNull

private class BridgeError(val code: String, message: String) : Exception(message)

private const val TOKEN_TIMEOUT_MS = 30_000L

class TinkerPaymentsNativeModule(private val context: ReactApplicationContext) : ReactContextBaseJavaModule(context) {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    private val tokenWaiters = ConcurrentHashMap<String, CompletableDeferred<String>>()
    private var listeners = 0
    private var observer: Job? = null

    override fun getName() = "TinkerPaymentsNative"

    override fun invalidate() {
        tokenWaiters.values.forEach { it.completeExceptionally(BridgeError("TOKEN_PROVIDER_ERROR", "React Native was reloaded.")) }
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
            Tinker.customerInfoUpdates.collect { emit("tinkerCustomerInfo", it.toJson()) }
        }
    }

    private fun emit(event: String, body: Map<String, Any?>): Boolean {
        if (!context.hasActiveReactInstance()) return false
        context.getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java).emit(event, Arguments.makeNativeMap(body))
        return true
    }

    @ReactMethod
    fun configure(publicKey: String, baseUrl: String?, logLevel: String?, applePayMerchantId: String?, promise: Promise) = respond(promise) {
        val level = when (logLevel) {
            "debug" -> LogLevel.DEBUG
            "error" -> LogLevel.ERROR
            "off" -> LogLevel.OFF
            else -> null
        }
        Tinker.configure(context, publicKey, baseUrl, level)
        null
    }

    @ReactMethod
    fun logIn(customerToken: String, promise: Promise) = respond(promise) { Tinker.logIn(customerToken).toJson() }

    @ReactMethod
    fun logInWithTokenProvider(promise: Promise) = respond(promise) {
        val module = WeakReference(this@TinkerPaymentsNativeModule)
        Tinker.logIn { (module.get() ?: throw BridgeError("TOKEN_PROVIDER_ERROR", "React Native was reloaded.")).requestToken() }.toJson()
    }

    @ReactMethod
    fun tokenProviderReply(requestId: String, token: String?, error: String?) {
        val waiter = tokenWaiters[requestId] ?: return
        if (token != null) waiter.complete(token) else waiter.completeExceptionally(BridgeError("TOKEN_PROVIDER_ERROR", error ?: "The token provider failed"))
    }

    @ReactMethod
    fun logOut(promise: Promise) = respond(promise) {
        Tinker.logOut()
        null
    }

    @ReactMethod
    fun getCustomerInfo(promise: Promise) = respond(promise) { Tinker.customerInfo().toJson() }

    @ReactMethod
    fun getEntitlement(identifier: String, promise: Promise) = respond(promise) { Tinker.entitlement(identifier).toJson() }

    @ReactMethod
    fun isEntitled(identifier: String, promise: Promise) = respond(promise) { Tinker.isEntitled(identifier) }

    @ReactMethod
    fun getOfferings(promise: Promise) = respond(promise) { Tinker.offerings().toJson() }

    @ReactMethod
    fun setAttributes(attributes: ReadableMap, promise: Promise) = respond(promise) {
        val values = attributes.keySetIterator().let { keys ->
            generateSequence { if (keys.hasNextKey()) keys.nextKey() else null }.associateWith {
                require(attributes.getType(it) == ReadableType.String || attributes.isNull(it)) { "Attribute '$it' must be a string or null (null deletes it)" }
                attributes.text(it)
            }
        }
        Tinker.setAttributes(values).toJson()
    }

    @ReactMethod
    fun purchase(pkg: ReadableMap, replacing: ReadableMap?, replacementMode: String?, promise: Promise) = respond(promise) {
        val result = Tinker.purchase(
            activity(),
            known(pkg),
            replacing?.let { known(it) },
            replacementMode?.let { ReplacementMode.valueOf(it) } ?: ReplacementMode.WITH_TIME_PRORATION,
        )
        when (result) {
            is PurchaseResult.Success -> mapOf("type" to "success", "customerInfo" to result.customerInfo.toJson())
            PurchaseResult.UserCancelled -> mapOf("type" to "userCancelled")
            PurchaseResult.Pending -> mapOf("type" to "pending")
        }
    }

    @ReactMethod
    fun restorePurchases(promise: Promise) = respond(promise) { Tinker.restorePurchases().toJson() }

    @ReactMethod
    fun getPaymentMethods(currency: String?, country: String?, promise: Promise) = respond(promise) {
        Tinker.paymentMethods(currency, country).map { it.toJson() }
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
            is PaymentResult.Success -> mapOf("type" to "success", "customerInfo" to result.customerInfo.toJson())
            is PaymentResult.Pending -> mapOf("type" to "pending", "paymentId" to result.paymentId)
            PaymentResult.Cancelled -> mapOf("type" to "cancelled")
            is PaymentResult.Failed -> mapOf("type" to "failed", "status" to result.status)
        }
    }

    @ReactMethod
    fun cancelSubscription(id: String, promise: Promise) = respond(promise) { Tinker.cancelSubscription(id).toJson() }

    @ReactMethod
    fun showManageSubscriptions(pkg: ReadableMap?, promise: Promise) = respond(promise) {
        Tinker.showManageSubscriptions(activity(), pkg?.let { known(it) })
        null
    }

    @ReactMethod
    fun presentPaywall(offering: String?, promise: Promise) = respond(promise) {
        when (val result = Tinker.presentPaywall(activity(), offering)) {
            is PaywallResult.Purchased -> mapOf("type" to "purchased", "customerInfo" to result.customerInfo.toJson())
            is PaywallResult.Restored -> mapOf("type" to "restored", "customerInfo" to result.customerInfo.toJson())
            PaywallResult.Dismissed -> mapOf("type" to "dismissed")
        }
    }

    private suspend fun requestToken(): String {
        val id = UUID.randomUUID().toString()
        val waiter = CompletableDeferred<String>()
        tokenWaiters[id] = waiter
        try {
            if (!emit("tinkerTokenRequest", mapOf("id" to id))) throw BridgeError("TOKEN_PROVIDER_ERROR", "React Native is not running.")
            return withTimeoutOrNull(TOKEN_TIMEOUT_MS) { waiter.await() }
                ?: throw BridgeError("TOKEN_PROVIDER_ERROR", "The token provider did not answer in ${TOKEN_TIMEOUT_MS / 1000} seconds.")
        } finally {
            tokenWaiters.remove(id)
        }
    }

    private fun activity() = context.currentActivity ?: throw BridgeError("NO_ACTIVITY", "There is no foreground activity. Call this while the app is in the foreground.")

    private suspend fun known(reference: ReadableMap) =
        Tinker.packageFor(reference.text("offeringIdentifier").orEmpty(), reference.text("identifier").orEmpty())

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
                error.retryAfter?.let { info.putString("retryAfter", it.toString()) }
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
            is PackageNotFoundError -> "PACKAGE_NOT_FOUND"
            is NothingToReplaceError -> {
                info.putString("productId", error.productId)
                "NOTHING_TO_REPLACE"
            }
            is LoginRequiredError -> "LOGIN_REQUIRED"
            is UseStoreBillingError -> "USE_STORE_BILLING"
            is WalletNotSupportedError -> "WALLET_NOT_SUPPORTED"
            is BridgeError -> error.code
            is IllegalArgumentException -> "INVALID_ARGUMENT"
            else -> "TINKER_ERROR"
        }
        promise.reject(code, error.message, info)
    }
}

private fun ReadableMap.text(name: String): String? = if (hasKey(name) && !isNull(name)) getString(name) else null

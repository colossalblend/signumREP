package pw.appbank.signum.data.threeu

import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import java.io.IOException
import java.util.concurrent.TimeUnit

/**
 * HTTP-клиент сервиса 3uTools (AirFair sync): шаг 2 и шаг 3 на a2-s.3u.com.
 * Сессия и cookie (asi) общие для обоих шагов; заголовки как у 3uTools.
 */
class ThreeUClient(
    private val endpoint: String = DEFAULT_ENDPOINT,
    private val http: OkHttpClient = defaultClient(),
) {
    private val cookies = LinkedHashMap<String, String>()

    fun step2(udid: String): ThreeUPack.Step2Result {
        val hex = ThreeUPack.normalizedUdidHex(udid) ?: error("3u: некорректный UDID устройства")
        val region = ThreeUPack.step2Region(hex)
        val body = ThreeUPack.makePack(region, ThreeUPack.STEP2_REQUEST)
        val response = post(body, "шаг 2")
        return ThreeUPack.parseStep2Response(response)
    }

    fun step3(
        deviceType: Long,
        keyTypeSupport: Long,
        step2Value: Long,
        udid: String,
        certificate: ByteArray,
        readyGrappa: ByteArray,
        rq: ByteArray,
        rqSig: ByteArray,
    ): ThreeUPack.Step3Result {
        val region = ThreeUPack.buildStep3Region(
            deviceType, keyTypeSupport, step2Value, udid, certificate, readyGrappa, rq, rqSig,
        )
        val body = ThreeUPack.makePack(region, ThreeUPack.STEP3_REQUEST)
        val response = post(body, "шаг 3")
        return ThreeUPack.parseStep3Response(response)
    }

    private fun post(body: ByteArray, label: String): ByteArray {
        val builder = Request.Builder()
            .url(endpoint)
            .post(body.toRequestBody("application/x-www-form-urlencoded".toMediaType()))
            .header("User-Agent", USER_AGENT)
            .header("Accept", "*/*")
            .header("Expect", "")
        val cookieHeader = cookies.entries.joinToString("; ") { "${it.key}=${it.value}" }
        if (cookieHeader.isNotEmpty()) builder.header("Cookie", cookieHeader)
        val response = try {
            http.newCall(builder.build()).execute()
        } catch (e: IOException) {
            error("3u: нет связи с сервером авторизации ($label). Проверьте интернет и повторите.")
        }
        return response.use { resp ->
            storeCookies(resp.headers("Set-Cookie"))
            val bytes = resp.body?.bytes() ?: ByteArray(0)
            if (!resp.isSuccessful) error("3u: сервер авторизации ответил HTTP ${resp.code} ($label)")
            bytes
        }
    }

    private fun storeCookies(headers: List<String>) {
        for (header in headers) {
            for (part in header.split(',')) {
                val pair = part.substringBefore(';').trim()
                val eq = pair.indexOf('=')
                if (eq <= 0) continue
                val name = pair.substring(0, eq).trim()
                val value = pair.substring(eq + 1).trim()
                if (name.isEmpty() || name.any { it.isWhitespace() }) continue
                cookies.remove(name)
                cookies[name] = value
            }
        }
    }

    companion object {
        const val DEFAULT_ENDPOINT = "https://a2-s.3u.com?pc_vs=9.01.010"
        private const val USER_AGENT =
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 " +
                "(KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36"

        private fun defaultClient(): OkHttpClient = OkHttpClient.Builder()
            .callTimeout(30, TimeUnit.SECONDS)
            .connectTimeout(10, TimeUnit.SECONDS)
            .readTimeout(15, TimeUnit.SECONDS)
            .writeTimeout(15, TimeUnit.SECONDS)
            .followRedirects(false)
            .build()
    }
}

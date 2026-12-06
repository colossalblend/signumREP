package pw.appbank.signum.data.api

import okhttp3.CertificatePinner
import okhttp3.ConnectionPool
import okhttp3.Interceptor
import okhttp3.OkHttpClient
import okhttp3.Protocol
import okhttp3.Response
import java.io.IOException
import java.util.concurrent.TimeUnit

object Http {
    private val apiHost: String get() = Hx.apiHost()

    /**
     * Общий пул соединений для всех клиентов Apple.
     *
     * apple/appleFollow/itunes/itunesNoFollow ходят на одни и те же узлы
     * (buy.itunes.apple.com, pNN-buy.itunes.apple.com, idmsa.apple.com). Со
     * своим пулом у каждого на один и тот же хост открывалось до четырёх TLS-
     * рукопожатий вместо одного: на мобильной сети это сотни миллисекунд на
     * каждом шаге входа. newBuilder() наследует пул от родителя, но apple и
     * itunes строятся независимо — поэтому пул задаётся явно.
     */
    private val applePool = ConnectionPool(5, 5, TimeUnit.MINUTES)

    /**
     * Строка в запись для поддержки на каждый запрос.
     *
     * Тела не читаем: у ответа оно одноразовое, и вычитать его здесь значит
     * отобрать у вызывающего кода. Берём длину из заголовка и первые байты
     * только у своего API — у Apple там подписи и токены.
     */
    private val diagInterceptor = Interceptor { chain ->
        val req = chain.request()
        if (!DiagLog.isActive()) return@Interceptor chain.proceed(req)
        val started = System.currentTimeMillis()
        try {
            val resp = chain.proceed(req)
            val len = resp.header("Content-Length")?.toLongOrNull()
                ?: resp.body?.contentLength()?.takeIf { it >= 0 } ?: -1L
            DiagLog.http(req.method, req.url.toString(), resp.code, len, null)
            resp
        } catch (e: Throwable) {
            DiagLog.httpFail(req.method, req.url.toString(), e.message ?: e.javaClass.simpleName)
            throw e
        } finally {
            val ms = System.currentTimeMillis() - started
            if (ms > 10_000) DiagLog.note("http", "медленно ${ms} мс ${req.url}")
        }
    }

    /**
     * Повтор транзиентных сбоев по [RetryPolicy].
     *
     * Прикладной интерцептор (addInterceptor), а не сетевой: повтор должен
     * пережить смену маршрута и пересоздание соединения, а сетевой слой
     * привязан к конкретному подключению.
     *
     * Что повторяется, решает RetryPolicy, и главное его правило — POST входа
     * и проверки кода 2FA не повторяются никогда: второй такой запрос сжигает
     * код 2FA и наращивает счётчик неудачных попыток у Apple.
     */
    private val retryInterceptor = Interceptor { chain -> proceedWithRetry(chain) }

    /**
     * До [RetryPolicy.MAX_RETRIES] попыток, после которых возможен повтор, и
     * одна последняя попытка без повтора: её ответ или исключение уходят
     * вызывающему коду как есть. Цикл конечен по построению.
     */
    private fun proceedWithRetry(chain: Interceptor.Chain): Response {
        val req = chain.request()
        for (attempt in 1..RetryPolicy.MAX_RETRIES) {
            val wait: Long = try {
                val resp = chain.proceed(req)
                if (!RetryPolicy.shouldRetryResponse(req.method, resp.code, attempt)) return resp
                val code = resp.code
                val ms = RetryPolicy.delayMs(attempt, RetryPolicy.parseRetryAfterMs(resp.header("Retry-After")))
                // Тело ответа одноразовое и держит соединение: без close()
                // несколько повторов дают «leaked connection» в логе OkHttp.
                resp.close()
                DiagLog.note("http", "повтор $code через $ms мс: ${req.url}")
                ms
            } catch (e: IOException) {
                if (chain.call().isCanceled()) throw e
                if (!RetryPolicy.shouldRetryFailure(req.method, e, attempt)) throw e
                val ms = RetryPolicy.delayMs(attempt)
                DiagLog.note("http", "повтор после ${e.javaClass.simpleName} через $ms мс: ${req.url}")
                ms
            }
            pause(wait)
            // Человек ушёл с экрана, вызов отменён: повторять уже некому.
            if (chain.call().isCanceled()) throw IOException("Запрос к Apple отменён.")
        }
        return chain.proceed(req)
    }

    private fun pause(ms: Long) {
        if (ms <= 0) return
        try {
            Thread.sleep(ms)
        } catch (interrupted: InterruptedException) {
            Thread.currentThread().interrupt()
            throw IOException("Запрос к Apple отменён.", interrupted)
        }
    }

    // Клиенты пересоздаются при смене прокси: OkHttp не позволяет изменить
    // прокси у готового клиента, а настройку человек меняет на ходу.
    fun rebuild() {
        apple = buildApple()
        appleFollow = apple.newBuilder().followRedirects(true).followSslRedirects(true).build()
        api = buildApi()
        itunes = buildItunes()
        itunesNoFollow = itunes.newBuilder().followRedirects(false).followSslRedirects(false).build()
        cdn = buildCdn()
    }

    /**
     * Клиент для авторизованных запросов к Apple.
     *
     * callTimeout(90) — потолок на ВЕСЬ вызов. connect/read ограничивают только
     * отдельную операцию, поэтому цепочка «подключились, Apple отдаёт по байту,
     * редирект, снова подключились» не упиралась ни в один из них, и экран
     * входа висел бесконечно. 90 с с запасом хватает на полный вход с 2FA и
     * перенаправлениями пода (StorePodRouting делает до 6 шагов).
     */
    private fun buildApple(): OkHttpClient = ProxyConfig.wrap(OkHttpClient.Builder()
        .addInterceptor(diagInterceptor)
        .addInterceptor(retryInterceptor)
        .connectionPool(applePool)
        .callTimeout(90, TimeUnit.SECONDS)
        .connectTimeout(20, TimeUnit.SECONDS)
        .readTimeout(45, TimeUnit.SECONDS)
        .writeTimeout(45, TimeUnit.SECONDS)
        .followRedirects(false)
        .followSslRedirects(false)
        .protocols(listOf(Protocol.HTTP_1_1))
        .sslSocketFactory(AppleTrust.socketFactory, AppleTrust.trustManager))
        .build()

    @Volatile var apple: OkHttpClient = buildApple()
        private set

    @Volatile var appleFollow: OkHttpClient =
        apple.newBuilder().followRedirects(true).followSslRedirects(true).build()
        private set

    private fun buildApi(): OkHttpClient = ProxyConfig.wrap(OkHttpClient.Builder()
        .addInterceptor(diagInterceptor)
        .addInterceptor(retryInterceptor)
        .callTimeout(45, TimeUnit.SECONDS)
        .connectTimeout(15, TimeUnit.SECONDS)
        .readTimeout(25, TimeUnit.SECONDS)
        .certificatePinner(
            CertificatePinner.Builder()
                // leaf SPKI (YR1-issued, until 2026-11-25)
                .add(apiHost, "sha256/FkWuDT/bdBonQrGCRPQJ75lLXXWYP2znbMTSiS+2Nzs=")
                // previous leaf SPKI
                .add(apiHost, "sha256/WBjB4nAkcd+KG3ls1/yjNqq/Qxq3y2k9CJTQmScjd+A=")
                // Let's Encrypt YR1
                .add(apiHost, "sha256/LoMHBotttiDko50Gi13uXW71eIy7LAttI+rYT8wXF4w=")
                // Let's Encrypt YR2
                .add(apiHost, "sha256/nWN7PSep5XDQdge5zK24CnCRXHr3KvzhKEGxsdqCX9E=")
                // Let's Encrypt E5 / E6 / R10 / R11
                .add(apiHost, "sha256/NYbU7PBwV4y9J67c4guWTki8FJ+uudrXL0a4V4aRcrg=")
                .add(apiHost, "sha256/0Bbh/jEZSKymTy3kTOhsmlHKBB32EDu1KojrP3YfV9c=")
                .add(apiHost, "sha256/K7rZOrXHknnsEhUH8nLL4MZkejquUuIvOIr6tCa0rbo=")
                .add(apiHost, "sha256/bdrBhpj38ffhxpubzkINl0rG+UyossdhcBYj+Zx2fcc=")
                .build(),
        ))
        .build()

    @Volatile var api: OkHttpClient = buildApi()
        private set

    private fun buildItunes(): OkHttpClient = ProxyConfig.wrap(OkHttpClient.Builder()
        .addInterceptor(diagInterceptor)
        .addInterceptor(retryInterceptor)
        .connectionPool(applePool)
        .callTimeout(60, TimeUnit.SECONDS)
        .connectTimeout(15, TimeUnit.SECONDS)
        .readTimeout(40, TimeUnit.SECONDS)
        .followRedirects(true)
        .protocols(listOf(Protocol.HTTP_1_1))
        .sslSocketFactory(AppleTrust.socketFactory, AppleTrust.trustManager))
        .build()

    @Volatile var itunes: OkHttpClient = buildItunes()
        private set

    @Volatile var itunesNoFollow: OkHttpClient =
        itunes.newBuilder().followRedirects(false).followSslRedirects(false).build()
        private set

    /**
     * Загрузка IPA с CDN Apple.
     *
     * callTimeout здесь НЕ ставится сознательно: файлы бывают по несколько
     * гигабайт, и любой потолок на весь вызов обрывал бы честную долгую
     * загрузку. Ограничения остаются на отдельные операции (connect/read/write).
     * Повторы тоже не нужны: докачка устроена на уровне UpdateDownloader и
     * очереди задач, а слепой повтор гигабайтного GET только съел бы трафик.
     */
    private fun buildCdn(): OkHttpClient = ProxyConfig.wrap(OkHttpClient.Builder()
        .addInterceptor(diagInterceptor)
        .connectTimeout(30, TimeUnit.SECONDS)
        .readTimeout(15, TimeUnit.SECONDS)
        .writeTimeout(60, TimeUnit.SECONDS)
        .followRedirects(true)
        .followSslRedirects(true)
        .retryOnConnectionFailure(true)
        .protocols(listOf(Protocol.HTTP_1_1))
        .addInterceptor { chain ->
            val req = chain.request().newBuilder()
                .header("Accept-Encoding", "identity")
                .build()
            chain.proceed(req)
        })
        .build()

    @Volatile var cdn: OkHttpClient = buildCdn()
        private set
}

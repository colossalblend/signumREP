package pw.appbank.signum.data.api

object AutoLog {
    private val coordinator = Regex("""\bixerrordomain\s+(?:code\s*=\s*)?46\b""")
    fun report(source: String, message: String, detail: String? = null) {
        if (source != "ui" || !DiagLog.isRecording() || skip(message)) return
        // Текст нужен только классификатору. В текущую запись попадает лишь код.
        DiagLog.event(classify("${message.take(4000)}\n${detail.orEmpty().take(4000)}"))
    }

    internal fun classify(text: String): DiagEvent {
        val t = text.lowercase()
        fun has(vararg needles: String) = needles.any { it in t }
        return when {
            coordinator.containsMatchIn(t) || has("coordinated app install already exists") -> when {
                has("airtraffic") -> DiagEvent.INSTALL_IX46_AIRTRAFFIC
                has("app store") -> DiagEvent.INSTALL_IX46_APP_STORE
                else -> DiagEvent.INSTALL_IX46
            }
            has("медиаматериалы и покупки") && !has("apiinternalerror") -> DiagEvent.INSTALL_STORE_SIGN_IN
            has("app store не вернул файл", "empty songlist") -> DiagEvent.STORE_NO_FILE
            has("войдите в apple id заново", "сессия истекла", "запросил повторный вход") -> DiagEvent.STORE_LOGIN_NEEDED
            has("на android недостаточно места", "на телефоне недостаточно места") -> DiagEvent.LOCAL_STORAGE_FULL
            has("слишком много запросов к apple", "слишком много попыток") -> DiagEvent.STORE_RATE_LIMITED
            has("сервис apple временно недоступен") -> DiagEvent.STORE_UNAVAILABLE
            has("после отправки ipa", "iphone не подтвердил установку") -> DiagEvent.INSTALL_UNCONFIRMED
            has("нет связи с выбранным iphone по wi-fi", "потеряна связь с iphone по wi-fi") -> DiagEvent.WIFI_DEVICE_LOST
            // Вложенная причина установки точнее общей ошибки installation_proxy.
            has("no space left on device", "nsposixerrordomain code=28", "nscocoaerrordomain code=640",
                "enospc", "notenoughspace", "insufficientstorage", "insufficient space", "недостаточно места", "нехватки места") ->
                DiagEvent.INSTALL_DEVICE_FULL
            has("minimumosversion", "deviceosversiontoolow", "incompatibleosversion", "devicefamily",
                "missingdevicecapabilities", "incorrectarchitecture", "requires a newer version of ios",
                "нужна более новая ios", "для этой сборки нужна ios", "несовместима с моделью") ->
                DiagEvent.INSTALL_INCOMPATIBLE
            has("packageextractionfailed", "packageinspectionfailed", "missingbundleexecutable", "invalidinfoplist",
                "zipmetadata", "invalid archive", "invalidpackage", "не смог прочитать пакет", "внутри ipa",
                "не указан идентификатор приложения", "не указан исполняемый файл приложения") ->
                DiagEvent.INSTALL_PACKAGE_INVALID
            has("applicationverificationfailed", "при проверке подписи", "не подтвердил подпись", "профиль подписи",
                "профилем подписи", "сертификат приложения", "подпись не совпадает") -> DiagEvent.APP_VERIFICATION_FAILED
            has("apiinternalerror") -> DiagEvent.INSTALL_API_INTERNAL
            has("could not be found in the keyring", "errkeynotfound") ->
                DiagEvent.KEYRING_ITEM_MISSING
            has("keyunwrap", "integrity check failed", "illegal base64") ->
                DiagEvent.KEYRING_DECRYPT_FAILED
            has("not logged in", "вход в apple id не сохранился") ->
                DiagEvent.NOT_LOGGED_IN
            has("password token", "устарела") ->
                DiagEvent.PASSWORD_TOKEN_EXPIRED
            has("sapsigner", "sap helper", "actionsignature") ->
                DiagEvent.SAP_SIGNER_FAILED
            has("anisette", "x-apple-i-md") ->
                DiagEvent.ANISETTE_UNAVAILABLE
            has("неверный пароль", "bad login") ->
                DiagEvent.BAD_PASSWORD
            has("нет в покупках", "нет доступных версий") ->
                DiagEvent.NOT_PURCHASED
            has("account not in store", "accountnotinstore") ->
                DiagEvent.STOREFRONT_MISMATCH
            has("iphone не найден", "device not found", "no device") ->
                DiagEvent.DEVICE_NOT_FOUND
            has("не удалось установить доверие", "pairing", "trust") ->
                DiagEvent.DEVICE_TRUST_FAILED
            has("timeout", "timed out", "не ответил вовремя") ->
                DiagEvent.NETWORK_TIMEOUT
            has("unable to resolve host", "connection reset", "не удалось подключиться") ->
                DiagEvent.NETWORK_UNREACHABLE
            has("не удалось выполнить поиск") ->
                DiagEvent.SEARCH_FAILED
            else -> DiagEvent.UNCLASSIFIED
        }
    }

    private fun skip(message: String): Boolean {
        if (message.isBlank()) return true
        val lower = message.lowercase()
        if ("отменено" in lower || "cancelled" in lower) return true
        if ("signum_2fa_required" in lower) return true
        if ("введите код" in lower || ("нужен код" in lower && "iphone" in lower)) return true
        return false
    }
}

package pw.appbank.signum.ui.components

import android.os.SystemClock
import android.util.LruCache
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.delay
import kotlinx.coroutines.Job
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.launch
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.sync.Semaphore
import kotlinx.coroutines.sync.withPermit
import okhttp3.Call
import okhttp3.Callback
import okhttp3.Request
import okhttp3.Response
import org.json.JSONException
import org.json.JSONObject
import pw.appbank.signum.data.api.Http
import pw.appbank.signum.data.apple.StoreProtocol
import pw.appbank.signum.data.catalog.StoreSearch
import pw.appbank.signum.ui.theme.signumColors
import java.io.IOException
import java.util.Locale
import java.util.concurrent.TimeUnit
import kotlin.coroutines.resume

private const val PAGE_SIZE = 6
private const val CACHE_TTL_MS = 15 * 60_000L
private val lookupSlots = Semaphore(3)
private enum class Availability { Available, Missing, Failed }
private data class CachedRegion(val value: Availability, val time: Long)
private val lookupCache = LruCache<String, CachedRegion>(1024)

private data class Market(val iso: String, val name: String, val english: String, val iso3: String) {
    val flag = buildString { iso.forEach { appendCodePoint(0x1F1E6 + (it - 'A')) } }
}

private val markets by lazy {
    val ru = Locale.forLanguageTag("ru")
    val first = listOf("RU", "US", "TR", "KZ", "UA", "GB")
    // Диапазон таблицы STOREFRONTS в StoreProtocol; пропуски игнорируются.
    (143441..143624).mapNotNull { StoreProtocol.countryCodeFromStorefront(it.toString()) }
        .distinct().map { iso ->
            val locale = Locale("", iso)
            Market(iso, locale.getDisplayCountry(ru), locale.getDisplayCountry(Locale.ENGLISH),
                runCatching { locale.isO3Country }.getOrDefault(""))
        }.sortedWith(compareBy<Market> { first.indexOf(it.iso).takeIf { n -> n >= 0 } ?: first.size }
            .thenBy { it.name })
}

@Composable
fun StoreRegions(appStoreId: String) {
    val id = appStoreId.trim()
    if (!StoreSearch.isAdamId(id) || id.first() == '0') return
    val c = signumColors
    var expanded by remember(id) { mutableStateOf(false) }
    Column(Modifier.fillMaxWidth().clip(ControlShape).background(c.inset).border(1.dp, c.border, ControlShape)) {
        Row(
            Modifier.fillMaxWidth().clickable(role = Role.Button, onClickLabel = if (expanded) "Свернуть" else "Развернуть") {
                expanded = !expanded
            }.heightIn(min = 48.dp).padding(horizontal = 12.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            Icon(Icons.Outlined.Public, null, Modifier.size(20.dp), tint = c.text)
            Text("Регионы App Store", Modifier.weight(1f), color = c.text, style = MaterialTheme.typography.titleSmall)
            Icon(if (expanded) Icons.Outlined.ExpandLess else Icons.Outlined.ExpandMore, null, tint = c.muted)
        }
        if (expanded) key(id) { MarketPage(id) }
    }
}

@Composable
private fun MarketPage(id: String) {
    val c = signumColors
    val scope = rememberCoroutineScope()
    val results = remember(id) { mutableStateMapOf<String, Availability>() }
    var scan by remember { mutableStateOf<Job?>(null) }
    var scanning by remember { mutableStateOf(false) }
    val completed = results.count { it.value != Availability.Failed }
    val available = results.count { it.value == Availability.Available }
    var query by remember { mutableStateOf("") }
    val term = query.trim()
    val matches = remember(term) {
        if (term.isEmpty()) markets else markets.filter {
            it.iso.startsWith(term, true) || it.iso3.startsWith(term, true) ||
                it.name.contains(term, true) || it.english.contains(term, true)
        }.sortedByDescending { it.iso.equals(term, true) || it.iso3.equals(term, true) }
    }
    var start by remember(term) { mutableIntStateOf(0) }
    val end = minOf(start + PAGE_SIZE, matches.size)
    Column(Modifier.padding(horizontal = 12.dp).padding(bottom = 8.dp)) {
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            Text("Есть: $available · $completed из ${markets.size}", Modifier.weight(1f), color = c.muted,
                style = MaterialTheme.typography.labelMedium)
            TextAction(when {
                scanning -> "Остановить"
                completed == markets.size -> "Проверено"
                scan == null -> "Проверить все"
                else -> "Продолжить"
            }, enabled = scanning || completed < markets.size, onClick = {
                if (scanning) scan?.cancel() else {
                    scanning = true
                    scan = scope.launch {
                        try {
                            for (batch in markets.chunked(3)) {
                                batch.map { market -> async {
                                    val iso = market.iso
                                    if (results[iso] == null || results[iso] == Availability.Failed) {
                                        results[iso] = checkMarket(id, iso)
                                    }
                                } }.awaitAll()
                                // Don't continue the batch scan during a network outage.
                                if (batch.size == 3 && batch.all { results[it.iso] == Availability.Failed }) break
                                delay(350)
                            }
                        } finally { scanning = false }
                    }
                }
            })
        }
        if (completed > 0) ProgressBar(completed.toFloat() / markets.size)
        SearchField(query, { query = it.take(80) }, "Страна или ISO")
        if (matches.isEmpty()) {
            Text("Попробуйте другое название или ISO", Modifier.padding(vertical = 12.dp),
                color = c.text, style = MaterialTheme.typography.bodySmall)
        }
        for (market in matches.subList(start, end)) key(market.iso) {
            MarketRow(id, market, term.isNotEmpty(), results, scanning)
        }
        if (matches.size > PAGE_SIZE) {
            RowDivider()
            Row(Modifier.fillMaxWidth(), Arrangement.SpaceBetween, Alignment.CenterVertically) {
                IconButton(onClick = { start -= PAGE_SIZE }, enabled = start > 0) {
                    Icon(Icons.Outlined.ChevronLeft, "Предыдущие регионы")
                }
                Text("${start + 1}–$end / ${matches.size}", color = c.muted, style = MaterialTheme.typography.labelMedium)
                IconButton(onClick = { start += PAGE_SIZE }, enabled = end < matches.size) {
                    Icon(Icons.Outlined.ChevronRight, "Следующие регионы")
                }
            }
        }
    }
}

@Composable
private fun MarketRow(id: String, market: Market, searching: Boolean, results: MutableMap<String, Availability>, scanning: Boolean) {
    val c = signumColors
    val cacheKey = "$id:${market.iso}"
    val result = results[market.iso]
    var attempt by remember { mutableIntStateOf(0) }
    LaunchedEffect(cacheKey, attempt, scanning) {
        if (!scanning && result == null) {
            if (searching && attempt == 0) delay(300)
            results[market.iso] = checkMarket(id, market.iso)
        }
    }
    Row(Modifier.fillMaxWidth().heightIn(min = 48.dp), Arrangement.spacedBy(8.dp), Alignment.CenterVertically) {
        Text(market.flag, Modifier.clearAndSetSemantics { }, fontSize = 20.sp)
        Text(market.name, Modifier.weight(1f), color = c.text, style = MaterialTheme.typography.bodyMedium,
            maxLines = 2, overflow = TextOverflow.Ellipsis)
        Text(market.iso, color = c.muted, style = MaterialTheme.typography.labelMedium)
        Box(Modifier.width(72.dp), contentAlignment = Alignment.CenterEnd) {
            when (result) {
                null -> LoadingIndicator(Modifier.size(16.dp))
                Availability.Available -> StatusChip("Есть", c.success)
                Availability.Missing -> Text("Нет", color = c.muted, style = MaterialTheme.typography.labelMedium)
                Availability.Failed -> Row(
                    Modifier.clip(ControlShape).clickable(role = Role.Button, onClickLabel = "Повторить проверку") {
                        results.remove(market.iso)
                        attempt++
                    }.heightIn(min = 48.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(4.dp),
                ) {
                    Text("Сбой", color = c.danger, style = MaterialTheme.typography.labelMedium)
                    Icon(Icons.Outlined.Refresh, null, Modifier.size(16.dp), tint = c.danger)
                }
            }
        }
    }
}

private suspend fun checkMarket(id: String, iso: String): Availability = lookupSlots.withPermit {
    val key = "$id:$iso"
    cached(key) ?: lookup(id, iso).also {
        if (it != Availability.Failed) lookupCache.put(key, CachedRegion(it, SystemClock.elapsedRealtime()))
    }
}

private fun cached(key: String) = lookupCache.get(key)?.takeIf {
    SystemClock.elapsedRealtime() - it.time < CACHE_TTL_MS
}?.value

private suspend fun lookup(id: String, iso: String): Availability = suspendCancellableCoroutine { continuation ->
    val request = Request.Builder().url(StoreProtocol.lookupUrl(iso, adamId = id)).build()
    val call = Http.itunes.newCall(request)
    call.timeout().timeout(12, TimeUnit.SECONDS)
    continuation.invokeOnCancellation { call.cancel() }
    call.enqueue(object : Callback {
        override fun onFailure(call: Call, e: IOException) = continuation.resume(Availability.Failed)

        override fun onResponse(call: Call, response: Response) {
            val value = try {
                response.use {
                    if (it.code != 200) Availability.Failed
                    else parseLookup(it.peekBody(1_048_576L).string(), id)
                }
            } catch (_: IOException) {
                Availability.Failed
            } catch (_: JSONException) {
                Availability.Failed
            }
            continuation.resume(value)
        }
    })
}

private fun parseLookup(body: String, id: String): Availability {
    val root = JSONObject(body)
    val results = root.getJSONArray("results")
    if (root.has("errorMessage") || root.has("errorCode") || root.optInt("resultCount", -1) != results.length()) {
        return Availability.Failed
    }
    return when {
        results.length() == 0 -> Availability.Missing
        (0 until results.length()).any { results.optJSONObject(it)?.optString("trackId") == id } -> Availability.Available
        else -> Availability.Failed
    }
}

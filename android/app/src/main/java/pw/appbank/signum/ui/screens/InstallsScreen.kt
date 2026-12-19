package pw.appbank.signum.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.CheckCircle
import androidx.compose.material.icons.outlined.Close
import androidx.compose.material.icons.outlined.Download
import androidx.compose.material.icons.outlined.ErrorOutline
import androidx.compose.material.icons.outlined.InstallMobile
import androidx.compose.material.icons.outlined.KeyboardArrowDown
import androidx.compose.material.icons.outlined.KeyboardArrowUp
import androidx.compose.material.icons.outlined.PlayArrow
import androidx.compose.material.icons.outlined.Schedule
import androidx.compose.material.icons.outlined.SystemUpdate
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.material3.MaterialTheme
import androidx.compose.runtime.remember
import androidx.compose.ui.text.style.TextAlign
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import pw.appbank.signum.ui.components.rememberCopyText
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import pw.appbank.signum.data.models.InstallJob
import pw.appbank.signum.data.models.JobKind
import pw.appbank.signum.data.models.JobStatus
import pw.appbank.signum.ui.SignumViewModel
import pw.appbank.signum.ui.components.EmptyState
import pw.appbank.signum.ui.components.FilterPills
import pw.appbank.signum.ui.components.Notice
import pw.appbank.signum.ui.components.NoticeTone
import pw.appbank.signum.ui.components.PageHeader
import pw.appbank.signum.ui.components.Panel
import pw.appbank.signum.ui.components.ProgressBar
import pw.appbank.signum.ui.components.SecondaryButton
import pw.appbank.signum.ui.components.SectionHeader
import pw.appbank.signum.ui.components.StatusChip
import pw.appbank.signum.ui.components.TextAction
import pw.appbank.signum.ui.theme.SignumColors
import pw.appbank.signum.ui.theme.signumColors
import pw.appbank.signum.ui.theme.LocalReduceMotion
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import androidx.compose.ui.res.stringResource
import com.appbank.signum.R

@OptIn(ExperimentalLayoutApi::class)
@Composable
fun InstallsScreen(vm: SignumViewModel) {
    val queue = vm.engine.jobs
    val jobs by queue.jobsFlow.collectAsStateWithLifecycle()
    val history by queue.historyFlow.collectAsStateWithLifecycle()
    val paused by queue.paused.collectAsStateWithLifecycle()
    val s by vm.state.collectAsStateWithLifecycle()
    // Сверка каталога с приложениями на iPhone — только когда меняется один из
    // списков, а не на каждый процент загрузки в очереди.
    val updates = remember(s.catalog, s.installed) { vm.availableUpdates().distinctBy { it.first.id } }
    val c = signumColors
    val copy = rememberCopyText()
    val reduceMotion = LocalReduceMotion.current
    var filter by rememberSaveable { mutableStateOf("all") }

    val active = jobs.count { it.status == JobStatus.queued || it.status == JobStatus.running }
    val failed = jobs.count { it.status == JobStatus.failed }
    val finished = jobs.count { it.status == JobStatus.done || it.status == JobStatus.cancelled }
    val pendingCount = jobs.count { it.status == JobStatus.queued }
    val visibleJobs = jobs.filter { job ->
        when (filter) {
            "active" -> job.status == JobStatus.queued || job.status == JobStatus.running
            "failed" -> job.status == JobStatus.failed
            "done" -> job.status == JobStatus.done || job.status == JobStatus.cancelled
            else -> true
        }
    }
    val queuedIds = jobs.filter { it.status == JobStatus.queued }.map { it.id }

    LazyColumn(
        Modifier.fillMaxSize(),
        contentPadding = PaddingValues(start = 18.dp, end = 18.dp, top = 12.dp, bottom = 24.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        item {
            PageHeader(
                stringResource(R.string.inst_ustanovki),
                when {
                    active > 0 -> stringResource(R.string.inst_v_rabote_i_v, active)
                    updates.isNotEmpty() -> stringResource(R.string.inst_mozhno_obnovit_prilozheniy, updates.size)
                    else -> stringResource(R.string.inst_ochered_zagruzok_i_ustanovok)
                },
            )
        }

        if (paused) {
            item {
                Notice(
                    title = stringResource(R.string.inst_ochered_na_pauze),
                    text = stringResource(R.string.inst_tekuschaya_operatsiya_zavershitsya_ostalnye),
                    tone = NoticeTone.Warning,
                ) {
                    SecondaryButton(
                        stringResource(R.string.inst_prodolzhit_ochered),
                        onClick = { queue.setPaused(false) },
                        icon = Icons.Outlined.PlayArrow,
                        modifier = Modifier.fillMaxWidth(),
                    )
                }
            }
        }

        // Обновления живут здесь же, а не отдельным пунктом меню: поставленное
        // в очередь тут же появляется ниже, без перехода между экранами.
        if (updates.isNotEmpty()) {
            item {
                SectionHeader(stringResource(R.string.inst_dostupny_obnovleniya, updates.size)) {
                    TextAction(
                        if (s.bulkBusy) stringResource(R.string.inst_stavim) else stringResource(R.string.inst_obnovit_vse),
                        onClick = { vm.queueAllUpdates {} },
                        enabled = !s.bulkBusy,
                    )
                }
            }
            items(updates, key = { "upd-${it.first.id}" }) { (app, have) ->
                Panel {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        KindBadge(Icons.Outlined.SystemUpdate, c.brandSoft)
                        Spacer(Modifier.width(12.dp))
                        Column(Modifier.weight(1f)) {
                            Text(
                                app.title,
                                color = c.text,
                                fontWeight = FontWeight.SemiBold,
                                fontSize = 14.sp,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis,
                            )
                            Spacer(Modifier.height(2.dp))
                            Text("${have.version} → ${app.version}", color = c.muted, fontSize = 12.sp)
                        }
                        TextAction(stringResource(R.string.dev_obnovit), onClick = { vm.queueUpdate(app) {} }, enabled = !s.bulkBusy)
                    }
                }
            }
        }

        if (jobs.isEmpty()) {
            item {
                EmptyState(
                    icon = Icons.Outlined.InstallMobile,
                    title = stringResource(R.string.inst_ochered_pusta),
                    text = stringResource(R.string.inst_ustanovki_iz_kataloga_istorii),
                )
            }
        } else {
            item {
                FilterPills(
                    options = listOf(
                        Triple("all", stringResource(R.string.dev_vse), null),
                        Triple("active", stringResource(R.string.inst_aktivnye), active),
                        Triple("failed", stringResource(R.string.inst_oshibki), failed),
                        Triple("done", stringResource(R.string.inst_zavershennye), finished),
                    ),
                    selected = filter,
                    onSelect = { filter = it },
                )
            }
            // Действия над всей очередью — те же, что на ПК.
            // Действия переносятся на вторую строку: в один ряд «Пауза после
            // текущей», «Отменить ожидающие», «Повторить ошибки» и «Очистить»
            // не помещались и выдавливались за край экрана.
            item(key = "queue-actions") {
                FlowRow(
                    Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.spacedBy(4.dp),
                ) {
                    if (active > 0 || paused) {
                        TextAction(
                            if (paused) stringResource(R.string.inst_prodolzhit) else stringResource(R.string.inst_pauza_posle_tekuschey),
                            onClick = { queue.setPaused(!paused) },
                        )
                    }
                    if (pendingCount > 0) {
                        TextAction(stringResource(R.string.inst_otmenit_ozhidayuschie), onClick = queue::cancelPending, color = c.danger)
                    }
                    if (failed > 0) {
                        TextAction(stringResource(R.string.inst_povtorit_oshibki), onClick = { queue.retryFailed() })
                    }
                    if (failed + finished > 0) {
                        TextAction(stringResource(R.string.inst_ochistit_zavershennye), onClick = queue::clearFinished, color = c.muted)
                    }
                }
            }
            if (visibleJobs.isEmpty()) {
                item(key = "filter-empty") {
                    Text(
                        stringResource(R.string.inst_dlya_etogo_filtra_zadach),
                        color = c.muted,
                        style = MaterialTheme.typography.bodyMedium,
                        textAlign = TextAlign.Center,
                        modifier = Modifier.fillMaxWidth().padding(vertical = 12.dp),
                    )
                }
            }
        }

        items(visibleJobs, key = { it.id }) { job ->
            val position = queuedIds.indexOf(job.id)
            JobCard(
                modifier = if (reduceMotion) Modifier else Modifier.animateItem(),
                job = job,
                c = c,
                position = position,
                lastPosition = queuedIds.lastIndex,
                onCancel = { vm.cancelJob(job.id) },
                onRetry = { queue.retry(job.id) },
                onUsbRetry = if (queue.canRetryOverUsb(job.id)) { { queue.retryOverUsb(job.id) } } else null,
                onMove = { dir -> queue.move(job.id, dir) },
                onCopy = { copy(job.error ?: job.message) },
            )
        }

        if (history.isNotEmpty()) {
            item {
                SectionHeader(stringResource(R.string.inst_istoriya_deystviy)) {
                    TextAction(stringResource(R.string.inst_ochistit), onClick = queue::clearHistory, color = c.muted)
                }
            }
            item {
                Panel {
                    history.take(40).forEachIndexed { index, h ->
                        if (index > 0) Spacer(Modifier.height(10.dp))
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            val (icon, tint) = when (h.status) {
                                "done" -> Icons.Outlined.CheckCircle to c.success
                                "failed" -> Icons.Outlined.ErrorOutline to c.danger
                                else -> Icons.Outlined.Close to c.muted
                            }
                            Icon(icon, contentDescription = null, tint = tint, modifier = Modifier.size(18.dp))
                            Spacer(Modifier.width(10.dp))
                            Column(Modifier.weight(1f)) {
                                Text(
                                    h.title,
                                    color = c.text,
                                    fontSize = 13.sp,
                                    fontWeight = FontWeight.Medium,
                                    maxLines = 1,
                                    overflow = TextOverflow.Ellipsis,
                                )
                                Text(
                                    "${h.subtitle} · ${historyStatus(h.status, h.kind)}",
                                    color = c.muted,
                                    fontSize = 11.sp,
                                )
                            }
                            Text(timeLabel(h.finishedAt), color = c.muted, fontSize = 11.sp)
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun JobCard(
    modifier: Modifier = Modifier,
    job: InstallJob,
    c: SignumColors,
    position: Int,
    lastPosition: Int,
    onCancel: () -> Unit,
    onRetry: () -> Unit,
    onUsbRetry: (() -> Unit)?,
    onMove: (Int) -> Unit,
    onCopy: () -> Unit,
) {
    val running = job.status == JobStatus.running
    val queued = job.status == JobStatus.queued
    val canStop = queued || (running && job.phase != "cancel")
    val (statusColor, kindIcon) = when (job.status) {
        JobStatus.done -> c.success to Icons.Outlined.CheckCircle
        JobStatus.failed -> c.danger to Icons.Outlined.ErrorOutline
        JobStatus.cancelled -> c.muted to Icons.Outlined.Close
        JobStatus.queued -> c.muted to Icons.Outlined.Schedule
        JobStatus.running -> c.brandSoft to (if (job.kind == JobKind.export) Icons.Outlined.Download else Icons.Outlined.InstallMobile)
    }
    Panel(modifier) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            KindBadge(kindIcon, statusColor)
            Spacer(Modifier.width(12.dp))
            Column(Modifier.weight(1f)) {
                Text(
                    job.title,
                    color = c.text,
                    fontWeight = FontWeight.SemiBold,
                    fontSize = 14.sp,
                    maxLines = 2,
                    overflow = TextOverflow.Ellipsis,
                )
                Spacer(Modifier.height(3.dp))
                Row(verticalAlignment = Alignment.CenterVertically) {
                    StatusChip(if (job.phase == "shared") "Ссылка готова" else statusLabel(job.status, job.kind), statusColor)
                    Spacer(Modifier.width(6.dp))
                    Text(job.subtitle, color = c.muted, fontSize = 11.sp, maxLines = 1)
                }
            }
            if (queued) {
                IconButton(onClick = { onMove(-1) }, enabled = position > 0) {
                    Icon(Icons.Outlined.KeyboardArrowUp, contentDescription = stringResource(R.string.inst_vyshe), tint = if (position > 0) c.text else c.muted.copy(0.4f))
                }
                IconButton(onClick = { onMove(1) }, enabled = position in 0 until lastPosition) {
                    Icon(
                        Icons.Outlined.KeyboardArrowDown,
                        contentDescription = stringResource(R.string.inst_nizhe),
                        tint = if (position in 0 until lastPosition) c.text else c.muted.copy(0.4f),
                    )
                }
            }
            if (canStop) {
                IconButton(onClick = onCancel) {
                    Icon(Icons.Outlined.Close, contentDescription = stringResource(R.string.inst_otmenit), tint = c.muted)
                }
            }
        }
        if (running) {
            Spacer(Modifier.height(12.dp))
            Row(verticalAlignment = Alignment.Bottom) {
                Text(
                    job.message,
                    color = c.muted,
                    fontSize = 12.sp,
                    maxLines = 2,
                    overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.weight(1f),
                )
                Spacer(Modifier.width(8.dp))
                Text("${job.percent.toInt()}%", color = c.text, fontWeight = FontWeight.Bold, fontSize = 16.sp)
            }
            Spacer(Modifier.height(8.dp))
            ProgressBar(job.percent / 100f)
        } else if (queued) {
            Spacer(Modifier.height(8.dp))
            Text(
                if (position == 0) stringResource(R.string.inst_sleduyuschee, job.message) else job.message,
                color = c.muted,
                fontSize = 12.sp,
            )
        } else if (job.status == JobStatus.done && job.message.isNotBlank() && job.message != "Готово") {
            Spacer(Modifier.height(8.dp))
            Text(job.message, color = c.muted, fontSize = 12.sp, maxLines = 3, overflow = TextOverflow.Ellipsis)
        }
        job.error?.let { err ->
            Spacer(Modifier.height(10.dp))
            Box(
                Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(12.dp))
                    .background(c.danger.copy(alpha = 0.08f))
                    .padding(12.dp),
            ) {
                Column {
                    Text(err, color = c.danger, fontSize = 12.sp, lineHeight = 17.sp)
                    Spacer(Modifier.height(4.dp))
                    Text(errorHint(err), color = c.muted, fontSize = 11.sp, lineHeight = 15.sp)
                }
            }
        }
        if (job.status == JobStatus.failed || job.status == JobStatus.cancelled) {
            if (onUsbRetry != null) {
                Spacer(Modifier.height(8.dp))
                TextAction("Повторить по USB на том же iPhone", onClick = onUsbRetry)
            }
            Spacer(Modifier.height(6.dp))
            Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                if (job.retryable) {
                    TextAction(stringResource(R.string.inst_povtorit), onClick = onRetry)
                }
                if (job.error != null) {
                    TextAction(stringResource(R.string.inst_kopirovat), onClick = onCopy, color = c.muted)
                }
            }
        }
    }
}

@Composable
private fun KindBadge(icon: ImageVector, tint: Color) {
    Box(
        Modifier
            .size(40.dp)
            .clip(RoundedCornerShape(12.dp))
            .background(tint.copy(alpha = 0.13f)),
        contentAlignment = Alignment.Center,
    ) {
        Icon(icon, contentDescription = null, tint = tint, modifier = Modifier.size(20.dp))
    }
}

/**
 * Время в истории: сегодня — только часы, иначе с датой. Раньше порог был
 * «20 часов назад», и вчерашнее вечернее дело выглядело сегодняшним.
 */
private fun timeLabel(ms: Long): String {
    val day = SimpleDateFormat("yyyyMMdd", Locale.ROOT)
    val today = day.format(Date()) == day.format(Date(ms))
    val pattern = if (today) "HH:mm" else "d MMM, HH:mm"
    return SimpleDateFormat(pattern, Locale.forLanguageTag("ru")).format(Date(ms))
}

@Composable
private fun historyStatus(status: String, kind: String): String = when (status) {
    "done" -> when (kind) {
        "shared" -> "Ссылка на IPA подготовлена"
        JobKind.export.name -> stringResource(R.string.inst_sohraneno)
        else -> stringResource(R.string.inst_gotovo)
    }
    "failed" -> stringResource(R.string.inst_oshibka)
    else -> stringResource(R.string.inst_otmeneno)
}

@Composable
private fun errorHint(message: String): String {
    val value = message.lowercase()
    val next = when {
        "ixerrordomain 46" in value -> "Проверьте приложение на iPhone. Если оно не установилось, нажмите «Повторить» после завершения другой загрузки."
        "после отправки ipa" in value || "не подтвердил установку" in value -> "Сначала проверьте, появилось ли приложение на iPhone."
        "wi-fi" in value -> "Подключите iPhone и Android к одной сети. Для повтора по USB подключите этот же iPhone кабелем."
        "медиаматериалы и покупки" in value -> "Вход в Signum и вход в App Store на iPhone проверяются отдельно."
        "apiinternalerror" in value -> "В настройках включите запись для поддержки, повторите ошибку и нажмите «Отправить отчёт»."
        "подпись" in value || "источник ipa" in value -> "Проверьте подпись файла и срок действия сертификата."
        "места" in value && "iphone" in value -> "Освободите место в хранилище iPhone."
        "apple id" in value || "сесс" in value || "войдите" in value || "2fa" in value -> stringResource(R.string.inst_otkroyte_akkaunt_obnovite_vhod)
        "места" in value || "space" in value || "disk" in value -> stringResource(R.string.inst_osvobodite_mesto_na_telefone)
        "сеть" in value || "network" in value || "timeout" in value || "интернет" in value -> stringResource(R.string.inst_proverte_internet_i_povtorite)
        "верси" in value || "ios" in value || "совместим" in value -> stringResource(R.string.inst_proverte_minimalnuyu_versiyu_ios)
        "iphone" in value || "устройств" in value || "подключ" in value -> stringResource(R.string.inst_razblokiruyte_iphone_proverte_kabel)
        else -> stringResource(R.string.inst_povtorite_zadachu_esli_oshibka)
    }
    return stringResource(R.string.inst_chto_sdelat, next)
}

@Composable
private fun statusLabel(status: JobStatus, kind: JobKind): String {
    val export = kind == JobKind.export
    return when (status) {
        JobStatus.queued -> stringResource(R.string.inst_v_ocheredi)
        JobStatus.running -> when (kind) {
            JobKind.export -> stringResource(R.string.inst_zagruzka)
            JobKind.sign -> stringResource(R.string.inst_podpis)
            JobKind.install -> stringResource(R.string.inst_ustanovka)
        }
        JobStatus.done -> if (export) stringResource(R.string.inst_sohraneno_2) else stringResource(R.string.inst_ustanovleno)
        JobStatus.failed -> stringResource(R.string.inst_oshibka_2)
        JobStatus.cancelled -> stringResource(R.string.inst_otmeneno_2)
    }
}

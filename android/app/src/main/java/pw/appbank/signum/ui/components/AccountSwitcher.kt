package pw.appbank.signum.ui.components

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.ArrowDropDown
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import pw.appbank.signum.data.models.AuthStatus
import pw.appbank.signum.data.models.SessionState
import pw.appbank.signum.ui.theme.signumColors

@Composable
fun AccountSwitcher(
    auth: AuthStatus,
    busy: Boolean,
    onLogin: (String) -> Unit,
    onSwitch: (String) -> String?,
    modifier: Modifier = Modifier,
) {
    if (auth.accounts.isEmpty()) return
    val c = signumColors
    var expanded by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    val dismiss = {
        expanded = false
        error = null
    }
    Box(modifier.padding(horizontal = 8.dp)) {
        Row(
            Modifier.clip(ControlShape).background(c.inset).border(1.dp, if (expanded) c.brandSoft else c.border, ControlShape)
                .clickable(role = Role.Button, onClickLabel = "Выбрать Apple ID") { expanded = true }
                .heightIn(min = 48.dp).padding(horizontal = 8.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Column(Modifier.weight(1f)) {
                Text(auth.email ?: "Apple ID", color = c.text, style = MaterialTheme.typography.labelMedium,
                    maxLines = 1, overflow = TextOverflow.MiddleEllipsis)
                Text(when {
                    busy -> "Операция…"
                    auth.authenticated -> "Активен"
                    else -> "Нужен вход"
                }, color = if (auth.authenticated && !busy) c.success else c.muted,
                    style = MaterialTheme.typography.labelMedium, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
            Icon(Icons.Filled.ArrowDropDown, null, Modifier.size(20.dp), tint = c.muted)
        }
        DropdownMenu(
            expanded = expanded,
            onDismissRequest = dismiss,
            modifier = Modifier.widthIn(min = 280.dp, max = 352.dp),
            shape = CardShape,
            containerColor = c.dialog,
        ) {
            Text(error ?: if (busy) "Дождитесь завершения операции" else "Apple ID",
                modifier = Modifier.padding(horizontal = 16.dp, vertical = 8.dp).semantics { liveRegion = LiveRegionMode.Polite },
                style = MaterialTheme.typography.labelMedium, color = if (error == null) c.muted else c.danger)
            auth.accounts.forEach { account ->
                val current = account.email == auth.email
                val ready = if (current) auth.authenticated else account.sessionSaved && account.sessionState == SessionState.saved
                val status = when {
                    current && ready -> "Активен"
                    ready -> "Сессия сохранена"
                    account.sessionState == SessionState.needs_2fa -> "Нужен код"
                    account.sessionState == SessionState.expired -> "Вход истёк"
                    account.sessionState == SessionState.damaged -> "Нужен повторный вход"
                    else -> "Нужен вход"
                }
                DropdownMenuItem(
                    modifier = Modifier.background(if (current) c.selection else c.dialog).semantics { selected = current },
                    enabled = !busy && !(current && ready),
                    text = {
                        Column(Modifier.padding(vertical = 4.dp)) {
                            Text(account.email, color = c.text, style = MaterialTheme.typography.titleSmall)
                            Text(if (!ready && !busy) "$status · Войти" else status,
                                color = if (!ready) c.warning else if (current) c.success else c.muted,
                                style = MaterialTheme.typography.labelMedium)
                        }
                    },
                    onClick = {
                        if (!ready) {
                            dismiss()
                            onLogin(account.email)
                        } else {
                            error = onSwitch(account.email)
                            if (error == null) dismiss()
                        }
                    },
                )
            }
        }
    }
}

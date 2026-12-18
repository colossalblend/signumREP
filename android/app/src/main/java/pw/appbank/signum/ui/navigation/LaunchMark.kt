package pw.appbank.signum.ui.navigation

import android.graphics.ImageDecoder
import android.graphics.drawable.Animatable
import android.graphics.drawable.AnimatedImageDrawable
import android.graphics.drawable.Drawable
import android.os.Build
import android.widget.ImageView
import androidx.compose.animation.core.Animatable as Motion
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.res.colorResource
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView
import com.appbank.signum.R
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull

@Composable
internal fun LaunchMark(ready: Boolean, onFinish: () -> Unit) {
    val context = LocalContext.current
    val shown = remember { Motion(0f) }
    val opacity = remember { Motion(1f) }
    val loaded by rememberUpdatedState(ready)
    var mark by remember { mutableStateOf<Drawable?>(null) }
    LaunchedEffect(Unit) {
        launch { shown.animateTo(1f, tween(490)) }
        if (Build.VERSION.SDK_INT >= 28) {
            mark = withContext(Dispatchers.IO) {
                try {
                    ImageDecoder.decodeDrawable(ImageDecoder.createSource(context.assets, "signum-intro.webp"))
                } catch (_: java.io.IOException) { null }
            }
            (mark as? AnimatedImageDrawable)?.apply { repeatCount = 0; start() }
        }
        delay(if (mark is Animatable) 3600 else 650)
        withTimeoutOrNull(950) { snapshotFlow { loaded }.first { it } }
        opacity.animateTo(0f, tween(340))
        onFinish()
    }
    DisposableEffect(Unit) { onDispose { (mark as? Animatable)?.stop() } }
    Box(
        Modifier.fillMaxSize().graphicsLayer { alpha = opacity.value }.background(colorResource(R.color.signum_launch_background))
            .pointerInput(Unit) { awaitPointerEventScope { while (true) awaitPointerEvent().changes.forEach { it.consume() } } },
        contentAlignment = Alignment.Center,
    ) {
        AndroidView(
            factory = { ImageView(it).apply { setImageResource(R.drawable.signum_icon) } },
            update = { view -> mark?.let { if (view.drawable !== it) view.setImageDrawable(it) } },
            modifier = Modifier.size(96.dp),
        )
        Text("Signum", modifier = Modifier.offset(y = 84.dp).graphicsLayer { alpha = shown.value },
            color = androidx.compose.ui.graphics.Color.White, fontSize = 28.sp,
            fontWeight = FontWeight.SemiBold, letterSpacing = (-1).sp)
    }
}

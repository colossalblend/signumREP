package pw.appbank.signum.data.api

import android.util.Log

object DebugDump {
    fun pair(text: String) {
        if (com.appbank.signum.BuildConfig.DEBUG) Log.d("SignumPair", text)
    }
}

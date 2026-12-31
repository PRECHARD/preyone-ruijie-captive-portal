package com.preyone.launcher

import android.content.Intent
import android.os.Bundle
import android.widget.Button
import android.widget.CheckBox
import android.widget.TextView
import androidx.appcompat.app.AppCompatActivity
import androidx.core.splashscreen.SplashScreen.Companion.installSplashScreen

class MainActivity : AppCompatActivity() {

    override fun onCreate(savedInstanceState: Bundle?) {
        installSplashScreen()
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_main)

        val prefs = getSharedPreferences("preyone_launcher", MODE_PRIVATE)
        val remember = findViewById<CheckBox>(R.id.rememberChoice)
        val posBtn = findViewById<Button>(R.id.openPos)
        val invoiceBtn = findViewById<Button>(R.id.openInvoice)
        val terms = findViewById<TextView>(R.id.termsLink)

        val saved = prefs.getString("last_app", null)
        val remembered = prefs.getBoolean("remember_choice", false)
        remember.isChecked = remembered

        terms.setOnClickListener {
            startActivity(Intent(this, TermsActivity::class.java))
        }

        if (saved != null && remembered && savedIntent(saved) != null) {
            startActivity(savedIntent(saved))
            finish()
            return
        }

        posBtn.setOnClickListener { openApp("pos", remember.isChecked) }
        invoiceBtn.setOnClickListener { openApp("invoice", remember.isChecked) }
    }

    private fun openApp(appId: String, remember: Boolean) {
        val prefs = getSharedPreferences("preyone_launcher", MODE_PRIVATE)
        prefs.edit()
            .putString("last_app", appId)
            .putBoolean("remember_choice", remember)
            .apply()
        val intent = savedIntent(appId) ?: return
        startActivity(intent)
    }

    private fun savedIntent(appId: String): Intent? {
        val (name, url) = when (appId) {
            "pos" -> "Preyone POS" to "https://pos.preyone.com"
            "invoice" -> "Preyone Invoice" to "https://invoice.preyone.com"
            else -> return null
        }
        return Intent(this, WebAppActivity::class.java).apply {
            putExtra(WebAppActivity.EXTRA_NAME, name)
            putExtra(WebAppActivity.EXTRA_URL, url)
        }
    }
}

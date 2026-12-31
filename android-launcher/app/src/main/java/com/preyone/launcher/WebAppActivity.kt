package com.preyone.launcher

import android.annotation.SuppressLint
import android.graphics.Bitmap
import android.os.Bundle
import android.view.View
import android.webkit.CookieManager
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.ProgressBar
import androidx.activity.OnBackPressedCallback
import androidx.appcompat.app.AppCompatActivity

class WebAppActivity : AppCompatActivity() {

    private lateinit var webView: WebView
    private lateinit var progress: ProgressBar

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_web_app)

        val name = intent.getStringExtra(EXTRA_NAME) ?: "Preyone"
        val url = intent.getStringExtra(EXTRA_URL) ?: "https://pos.preyone.com"
        title = name

        webView = findViewById(R.id.webView)
        progress = findViewById(R.id.progress)

        val settings = webView.settings
        settings.javaScriptEnabled = true
        settings.domStorageEnabled = true
        settings.databaseEnabled = true
        settings.mixedContentMode = WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE
        settings.userAgentString = settings.userAgentString + " PreyoneLauncher/1.1"
        settings.loadsImagesAutomatically = true
        settings.mediaPlaybackRequiresUserGesture = false
        settings.setSupportZoom(true)
        settings.builtInZoomControls = true
        settings.displayZoomControls = false

        CookieManager.getInstance().setAcceptCookie(true)
        CookieManager.getInstance().setAcceptThirdPartyCookies(webView, true)

        webView.webChromeClient = object : WebChromeClient() {
            override fun onProgressChanged(view: WebView?, newProgress: Int) {
                progress.visibility = if (newProgress in 1..99) View.VISIBLE else View.GONE
                progress.progress = newProgress
            }
        }
        webView.webViewClient = object : WebViewClient() {
            override fun onPageStarted(view: WebView?, url: String?, favicon: Bitmap?) {
                progress.visibility = View.VISIBLE
            }
            override fun onPageFinished(view: WebView?, url: String?) {
                progress.visibility = View.GONE
            }
            override fun onReceivedError(view: WebView, request: WebResourceRequest, error: WebResourceError) {
                if (request.isForMainFrame) {
                    view.loadDataWithBaseURL(null, """
                        <html><body style='margin:0;background:#081014;color:#eef6f8;font-family:sans-serif;display:flex;align-items:center;justify-content:center;height:100vh'>
                        <div style='text-align:center;padding:24px;max-width:420px'>
                          <div style='font-size:28px;font-weight:800;margin-bottom:10px'>Connection issue</div>
                          <div style='color:#9ab0ba;line-height:1.7'>Preyone couldn't load this page. Check your connection and try again. Cached pages may still be available when you go back online.</div>
                        </div></body></html>
                    """.trimIndent(), "text/html", "UTF-8", null)
                }
            }
            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                val target = request.url.toString()
                val allowed = target.startsWith("https://pos.preyone.com") ||
                    target.startsWith("https://invoice.preyone.com") ||
                    target.startsWith("https://invoices.preyone.com") ||
                    target.startsWith("https://admin.preyone.com") ||
                    target.startsWith("https://api.preyone.com") ||
                    target.startsWith("https://preyone.com")
                return if (allowed) false else {
                    // open external links in browser
                    try { startActivity(android.content.Intent(android.content.Intent.ACTION_VIEW, request.url)) } catch (_: Exception) {}
                    true
                }
            }
        }

        webView.loadUrl(url)

        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                if (webView.canGoBack()) webView.goBack() else finish()
            }
        })
    }

    companion object {
        const val EXTRA_NAME = "extra_name"
        const val EXTRA_URL = "extra_url"
    }
}

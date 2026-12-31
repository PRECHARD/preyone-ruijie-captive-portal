package com.preyone.launcher

import android.os.Bundle
import android.widget.TextView
import androidx.appcompat.app.AppCompatActivity

class TermsActivity : AppCompatActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_terms)
        title = "Terms & Conditions"
        val body = findViewById<TextView>(R.id.termsBody)
        body.text = """
These Terms & Conditions ("Terms") govern your access to and use of the Preyone desktop/mobile launcher, Preyone POS, Preyone Invoice, and related services (collectively, the "Services") provided by Preyone (Pvt) Ltd ("Preyone", "we", "us"). By installing, accessing, or using the Services, you agree to these Terms.

1. USE OF THE SERVICES
You may use the Services only for lawful business purposes and in accordance with these Terms. You are responsible for all activity under your account, including activity by staff, cashiers, and authorised users.

2. ACCOUNTS & SECURITY
You must keep login credentials, PINs, and devices secure. You must notify Preyone promptly of any unauthorised access or suspected security incident. You are responsible for actions taken using your credentials.

3. SUBSCRIPTIONS, BILLING & PACKAGES
Some features require an active paid subscription or package. Package limits, device limits, and service entitlements apply according to your selected plan. Where a subscription lapses, expires, or is suspended, access to affected services may be restricted.

4. PAYMENTS & TRANSACTIONS
When you accept payments through the Services, you are responsible for verifying transactions, complying with applicable laws, and reconciling your records. Mobile money and online payment confirmations depend on third-party providers and network availability. Offline-recorded sales must be reviewed and synced when connectivity is restored.

5. DATA & PRIVACY
You retain responsibility for the business data you enter into the Services. Preyone processes data as needed to provide, secure, and improve the Services. You must ensure you have the right to collect and process customer information you store in the system.

6. AVAILABILITY & OFFLINE MODE
We aim for reliable service, but availability may be affected by maintenance, connectivity, third-party providers, or events outside our control. Offline features are provided for continuity; you are responsible for confirming queued/offline records after synchronisation.

7. ACCEPTABLE USE
Do not misuse, reverse engineer, disrupt, or attempt unauthorised access to the Services. Do not use the Services to store or transmit unlawful, fraudulent, or harmful content. Do not bypass package limits, security controls, or payment verification requirements.

8. INTELLECTUAL PROPERTY
The Services, software, branding, logos, and content are owned by Preyone or its licensors and are protected by applicable intellectual property laws.

9. DISCLAIMERS & LIMITATION OF LIABILITY
To the maximum extent permitted by law, the Services are provided "as is" and "as available". Preyone is not liable for indirect, incidental, special, consequential, or business-loss damages arising from use of the Services.

10. CHANGES
We may update these Terms from time to time. Continued use of the Services after updates means you accept the updated Terms.

11. CONTACT
Preyone (Pvt) Ltd
Website: https://preyone.com
WhatsApp: +263 77 132 7202

Copyright (c) 2026 Preyone (Pvt) Ltd. All rights reserved.
        """.trimIndent()
    }
}

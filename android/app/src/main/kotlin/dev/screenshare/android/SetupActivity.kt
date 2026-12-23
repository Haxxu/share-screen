package dev.screenshare.android

import android.app.Activity
import android.content.Intent
import android.os.Bundle
import android.view.inputmethod.EditorInfo
import android.widget.Button
import android.widget.EditText

/** Màn hình nhập địa chỉ server: lần chạy đầu, từ màn hình lỗi, hoặc từ shortcut khi giữ icon app. */
class SetupActivity : Activity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_setup)
        applyInsets(findViewById(R.id.setup_root))

        val field = findViewById<EditText>(R.id.address)
        if (savedInstanceState == null) field.setText(Prefs.origin(this).orEmpty())

        fun save() {
            val origin = ServerAddress.normalize(field.text.toString(), BuildConfig.DEBUG)
            if (origin == null) {
                field.error = getString(R.string.setup_invalid)
                return
            }
            Prefs.setOrigin(this, origin)
            // CLEAR_TASK: MainActivity cũ (đang trỏ server cũ) bị huỷ, cuộc gọi cũ kết thúc.
            startActivity(Intent(this, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TASK))
            finish()
        }

        findViewById<Button>(R.id.save).setOnClickListener { save() }
        field.setOnEditorActionListener { _, action, _ ->
            if (action == EditorInfo.IME_ACTION_DONE) save()
            action == EditorInfo.IME_ACTION_DONE
        }
    }
}

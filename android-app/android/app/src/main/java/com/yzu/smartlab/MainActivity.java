package com.yzu.smartlab;

import android.content.Context;
import android.hardware.camera2.CameraCharacteristics;
import android.hardware.camera2.CameraManager;
import android.os.Build;
import android.os.Bundle;
import android.speech.tts.TextToSpeech;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import com.getcapacitor.BridgeActivity;
import java.util.Locale;

public class MainActivity extends BridgeActivity {
    private TextToSpeech tts;
    private boolean ttsReady = false;
    private CameraManager cameraManager;
    private String torchCameraId = null;

    @Override
    public void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        initTorch();
        initTts();
        if (this.bridge != null && this.bridge.getWebView() != null) {
            this.bridge.getWebView().addJavascriptInterface(new HardwareBridge(), "SmartLabNative");
        }
    }

    private void initTorch() {
        try {
            cameraManager = (CameraManager) getSystemService(Context.CAMERA_SERVICE);
            if (cameraManager == null) return;
            for (String id : cameraManager.getCameraIdList()) {
                CameraCharacteristics chars = cameraManager.getCameraCharacteristics(id);
                Boolean hasFlash = chars.get(CameraCharacteristics.FLASH_INFO_AVAILABLE);
                Integer facing = chars.get(CameraCharacteristics.LENS_FACING);
                if (Boolean.TRUE.equals(hasFlash) && facing != null && facing == CameraCharacteristics.LENS_FACING_BACK) {
                    torchCameraId = id;
                    break;
                }
            }
        } catch (Throwable ignored) {
            torchCameraId = null;
        }
    }

    private void initTts() {
        try {
            tts = new TextToSpeech(getApplicationContext(), status -> {
                if (status == TextToSpeech.SUCCESS && tts != null) {
                    int res = tts.setLanguage(Locale.SIMPLIFIED_CHINESE);
                    ttsReady = (res != TextToSpeech.LANG_MISSING_DATA && res != TextToSpeech.LANG_NOT_SUPPORTED);
                    if (!ttsReady) {
                        tts.setLanguage(Locale.CHINA);
                        ttsReady = true;
                    }
                    tts.setSpeechRate(1.02f);
                }
            });
        } catch (Throwable ignored) {
            ttsReady = false;
        }
    }

    private void applyTorch(boolean on) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M || cameraManager == null || torchCameraId == null) {
            return;
        }
        try {
            cameraManager.setTorchMode(torchCameraId, on);
        } catch (Throwable ignored) {
            // Camera may be occupied by snapshot capture or unavailable
        }
    }

    @Override
    public void onDestroy() {
        applyTorch(false);
        if (tts != null) {
            try {
                tts.stop();
                tts.shutdown();
            } catch (Throwable ignored) {}
            tts = null;
        }
        super.onDestroy();
    }

    public class HardwareBridge {
        @JavascriptInterface
        public boolean hasTorch() {
            return torchCameraId != null;
        }

        @JavascriptInterface
        public boolean setTorch(boolean on) {
            if (torchCameraId == null) return false;
            runOnUiThread(() -> applyTorch(on));
            return true;
        }

        @JavascriptInterface
        public boolean speak(String text) {
            if (text == null || text.trim().isEmpty() || tts == null || !ttsReady) {
                return false;
            }
            final String safeText = text.trim().substring(0, Math.min(text.trim().length(), 180));
            runOnUiThread(() -> {
                try {
                    if (tts != null) {
                        tts.speak(safeText, TextToSpeech.QUEUE_FLUSH, null, "smartlab_tts_" + System.currentTimeMillis());
                    }
                } catch (Throwable ignored) {}
            });
            return true;
        }

        @JavascriptInterface
        public void stopSpeak() {
            runOnUiThread(() -> {
                try {
                    if (tts != null) tts.stop();
                } catch (Throwable ignored) {}
            });
        }
    }
}

package com.clipnest.app;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    private NativeLLMInterface nativeLLM;
    private NativeExportInterface nativeExport;

    @Override
    public void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        getBridge().getWebView().getSettings().setMediaPlaybackRequiresUserGesture(false);
        getBridge().getWebView().getSettings().setAllowFileAccess(true);
        getBridge().getWebView().getSettings().setAllowContentAccess(true);
        nativeLLM = new NativeLLMInterface(this, getBridge().getWebView());
        getBridge().getWebView().addJavascriptInterface(nativeLLM, "NativeLLM");
        nativeExport = new NativeExportInterface(this, getBridge().getWebView());
        getBridge().getWebView().addJavascriptInterface(nativeExport, "NativeExport");
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        if (requestCode == NativeExportInterface.STORAGE_PERMISSION && nativeExport != null) {
            nativeExport.permissionResult(grantResults.length > 0 && grantResults[0] == android.content.pm.PackageManager.PERMISSION_GRANTED);
        }
    }

    @Override
    public void onDestroy() {
        if (nativeLLM != null) nativeLLM.destroy();
        if (nativeExport != null) nativeExport.abortSave();
        super.onDestroy();
    }
}

package com.clipnest.app;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    private NativeLLMInterface nativeLLM;

    @Override
    public void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        nativeLLM = new NativeLLMInterface(this, getBridge().getWebView());
        getBridge().getWebView().addJavascriptInterface(nativeLLM, "NativeLLM");
    }

    @Override
    public void onDestroy() {
        if (nativeLLM != null) nativeLLM.destroy();
        super.onDestroy();
    }
}

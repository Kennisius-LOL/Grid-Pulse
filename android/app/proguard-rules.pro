# Keep JavascriptInterface methods
-keepclassmembers class com.gridpulse.app.MainActivity$GridPulseBridge {
    @android.webkit.JavascriptInterface <methods>;
}

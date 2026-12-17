-keep class org.webrtc.** { *; }

# WebRTC loads JniZero by name from JNI_OnLoad before Java references it.
-keep class org.jni_zero.** { *; }
# The AAR omits this generated bridge, which is referenced only by the unused class-loader setter.
-dontwarn org.jni_zero.JniZeroJni

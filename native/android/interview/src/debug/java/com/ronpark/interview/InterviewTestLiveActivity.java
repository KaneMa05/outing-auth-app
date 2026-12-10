package com.ronpark.interview;
/** Debug portal shares public Android random playback, preparation and result flow. */
public final class InterviewTestLiveActivity extends InterviewActivity {
    @Override public void onCreate(android.os.Bundle state){getIntent().putExtra("testApp",true);super.onCreate(state);}
}

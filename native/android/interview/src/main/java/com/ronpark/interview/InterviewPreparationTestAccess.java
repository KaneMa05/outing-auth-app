package com.ronpark.interview;

import org.json.*;

/** Mirrors iPhone's server-issued QA capability. A build flag or checkbox cannot grant it. */
final class InterviewPreparationTestAccess {
    static boolean available(boolean debug,boolean testApp,JSONObject response){
        if(!debug||!testApp||response==null||!response.optBoolean("ready")||response.optInt("totalLimit")!=10||response.optInt("remainingTotal")<=0)return false;
        JSONArray options=response.optJSONArray("availableTestScenarios");if(options==null)return false;
        for(int i=0;i<options.length();i++){JSONObject item=options.optJSONObject(i);if(item==null||!item.optString("id").equals("fixed-voice-v1")||item.optInt("maximumSeconds")!=1200)continue;int minimum=item.optInt("minimumSeconds",-1);if(minimum==900||minimum==0&&item.optString("completionPolicy").equals("questions_complete"))return true;}
        return false;
    }
    static boolean selected(boolean debug,boolean testApp,boolean serverAuthorized,boolean ready,boolean choice){return debug&&testApp&&serverAuthorized&&ready&&choice;}
}

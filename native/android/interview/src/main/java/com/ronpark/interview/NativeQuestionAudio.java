package com.ronpark.interview;
import android.content.Context;
import org.json.*;
import okhttp3.*;
import java.io.*;
import java.util.*;
import java.util.concurrent.TimeUnit;

/** Public exact-prompt recordings, cached only after byte count and SHA verification. */
final class NativeQuestionAudio {
    private final File root;
    private final Map<String,JSONObject> catalogs=new java.util.concurrent.ConcurrentHashMap<>();
    private final OkHttpClient http=new OkHttpClient.Builder().connectTimeout(10,TimeUnit.SECONDS).readTimeout(15,TimeUnit.SECONDS).callTimeout(20,TimeUnit.SECONDS).followRedirects(false).followSslRedirects(false).build();
    private final OkHttpClient metadataHttp=new OkHttpClient.Builder().connectTimeout(4,TimeUnit.SECONDS).readTimeout(6,TimeUnit.SECONDS).callTimeout(8,TimeUnit.SECONDS).followRedirects(false).followSslRedirects(false).build();
    NativeQuestionAudio(Context context){root=new File(context.getCacheDir(),"practice-question-audio");root.mkdirs();}
    private byte[] get(String raw,int limit)throws Exception {return get(raw,limit,http);}
    private byte[] get(String raw,int limit,OkHttpClient client)throws Exception {
        try(Response response=client.newCall(new Request.Builder().url(raw).build()).execute()){
            if(!response.isSuccessful()||response.body()==null||response.body().contentLength()>limit)throw new IOException();
            try(InputStream in=response.body().byteStream();ByteArrayOutputStream out=new ByteArrayOutputStream()){byte[] b=new byte[8192];int n;while((n=in.read(b))!=-1){if(out.size()+n>limit)throw new IOException();out.write(b,0,n);}return out.toByteArray();}
        }
    }
    private String[] categories(String mode){return mode.equals("job")?new String[]{"job","personality"}:new String[]{"personality","job"};}
    private JSONObject catalog(String mode)throws Exception {
        JSONObject catalog=catalogs.get(mode);if(catalog!=null)return catalog;
        JSONObject data=new JSONObject(new String(get("https://app.ronparkpass.com/assets/interview-"+mode+"-audio/catalog.json",8000000,metadataHttp),java.nio.charset.StandardCharsets.UTF_8));
        if(data.optInt("version")!=1)throw new IOException();catalog=new JSONObject();JSONArray rows=data.getJSONArray("clips");for(int i=0;i<rows.length();i++){JSONObject clip=rows.getJSONObject(i);catalog.put(clip.getString("id"),clip);}catalogs.put(mode,catalog);return catalog;
    }
    // Optional metadata loads in the background; listing questions never downloads MP3s.
    void prepare(String mode){if(!Arrays.asList("job","personality").contains(mode))return;for(String category:categories(mode))try{catalog(category);}catch(Exception ignored){}}
    private JSONObject matching(String mode,String id,String prompt){
        if(!Arrays.asList("job","personality").contains(mode))return null;
        for(String category:categories(mode)){JSONObject catalog=catalogs.get(category),clip=catalog==null?null:catalog.optJSONObject(id);if(clip!=null&&prompt.equals(clip.optString("prompt")))return clip;}return null;
    }
    String displayPrompt(String mode,String id,String prompt){JSONObject clip=matching(mode,id,prompt);if(clip==null)return prompt;String display=clip.optString("displayPrompt","");if(!display.trim().isEmpty())return display;String spoken=clip.optString("spokenPrompt","");return spoken.trim().isEmpty()?prompt:spoken;}
    String spokenPrompt(String mode,String id,String prompt){JSONObject clip=matching(mode,id,prompt);if(clip==null)return prompt;String spoken=clip.optString("spokenPrompt","");return spoken.trim().isEmpty()?prompt:spoken;}
    void close(){metadataHttp.dispatcher().cancelAll();http.dispatcher().cancelAll();}
    File resolve(String mode,String id,String prompt)throws Exception {
        if(!Arrays.asList("job","personality").contains(mode))throw new IOException();
        JSONObject clip=null;String source=mode;for(String category:categories(mode)){JSONObject available;try{available=catalog(category);}catch(Exception unavailable){continue;}JSONObject row=available.optJSONObject(id);if(row!=null&&prompt.equals(row.optString("prompt"))){clip=row;source=category;break;}}
        if(clip==null)throw new IOException();String base="https://app.ronparkpass.com/assets/interview-"+source+"-audio/",name=clip.getString("file"),hash=clip.getString("sha256");long bytes=clip.getLong("bytes");
        if(!name.matches("[A-Za-z0-9_-]+\\.mp3")||!hash.matches("[a-f0-9]{64}")||bytes<1||bytes>1048576)throw new IOException();File file=new File(root,name);if(file.isFile()&&file.length()==bytes&&InterviewPracticeStore.hash(file).equals(hash))return file;
        byte[] data=get(base+name,1048576);if(data.length!=bytes||!InterviewPracticeStore.hash(data).equals(hash))throw new IOException();File temporary=File.createTempFile("question-",".mp3",root);
        try{try(FileOutputStream out=new FileOutputStream(temporary)){out.write(data);out.getFD().sync();}if(file.exists()&&!file.delete())throw new IOException();if(!temporary.renameTo(file))throw new IOException();return file;}finally{temporary.delete();}
    }
}

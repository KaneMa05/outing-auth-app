package com.ronpark.interview;

import java.io.ByteArrayOutputStream;
import java.security.MessageDigest;
import java.util.*;
import org.json.JSONObject;
import okio.ByteString;

/** Bounded, ordered, authenticated-control-only approved-pcm-v1 assembler. */
final class InterviewApprovedAudio {
    static final class Clip {
        final String id,text,kind; final byte[] pcm;
        Clip(String id,String text,String kind,byte[] pcm){this.id=id;this.text=text;this.kind=kind;this.pcm=pcm;}
    }
    private final String run;
    private final Set<String> retired=new HashSet<>();
    private String id,text,kind,hash; private int bytes,chunks,sequence;
    private ByteArrayOutputStream buffer;
    InterviewApprovedAudio(String run){uuid(run);this.run=run;}
    String current(){return id;}
    static void require(boolean ok){if(!ok)throw new IllegalArgumentException("invalid_approved_audio");}
    static void uuid(String s){require(s!=null&&s.matches("(?i)[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}"));}
    static int integer(JSONObject e,String key,int min,int max){Object n=e.opt(key);require(n instanceof Number);double d=((Number)n).doubleValue();require(!Double.isNaN(d)&&!Double.isInfinite(d)&&d==Math.rint(d)&&d>=min&&d<=max);return (int)d;}
    void retire(String value){require(retired.contains(value)||retired.size()<512);retired.add(value);}
    Clip accept(JSONObject e)throws Exception {
        require(run.equals(e.optString("runId")));String next=e.optString("utteranceId"),type=e.optString("type");uuid(next);
        require(Arrays.asList("interview.playback.begin","interview.playback.chunk","interview.playback.commit","interview.playback.cancel").contains(type));
        if(retired.contains(next))return null;
        if(type.endsWith("cancel")){if(next.equals(id)){id=null;buffer=null;}retire(next);return null;}
        if(type.endsWith("begin")){
            require(id==null&&"pcm_s16le".equals(e.optString("format")));integer(e,"sampleRate",24000,24000);integer(e,"channels",1,1);
            String t=e.optString("text"),k=e.optString("kind"),h=e.optString("sha256");
            require(!t.trim().isEmpty()&&t.length()<=2000&&Arrays.asList("question","notice","closing").contains(k)&&h.matches("(?i)[0-9a-f]{64}"));
            int b=integer(e,"byteCount",2,2880000),c=integer(e,"chunkCount",1,120);require(b%2==0&&b<=c*24000&&c<=b/2);
            id=next;text=t;kind=k;hash=h.toLowerCase(Locale.ROOT);bytes=b;chunks=c;sequence=0;buffer=new ByteArrayOutputStream(b);return null;
        }
        require(next.equals(id));
        if(type.endsWith("chunk")){
            require(integer(e,"sequence",0,119)==sequence&&sequence<chunks);String encoded=e.optString("audio");require(encoded.length()<=32000);
            ByteString data=ByteString.decodeBase64(encoded);require(data!=null&&data.size()>0&&data.size()<=24000&&data.size()%2==0&&data.base64().equals(encoded)&&buffer.size()+data.size()<=bytes);
            buffer.write(data.toByteArray());sequence++;return null;
        }
        byte[] pcm=buffer.toByteArray();require(sequence==chunks&&pcm.length==bytes&&ByteString.of(MessageDigest.getInstance("SHA-256").digest(pcm)).hex().equals(hash));
        Clip clip=new Clip(id,text,kind,pcm);retire(id);id=null;buffer=null;return clip;
    }
}

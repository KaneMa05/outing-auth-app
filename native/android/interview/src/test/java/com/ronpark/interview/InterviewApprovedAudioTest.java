package com.ronpark.interview;
import org.junit.Test;
import static org.junit.Assert.*;
import org.json.JSONObject;
import java.security.MessageDigest;
import okio.ByteString;

public class InterviewApprovedAudioTest {
    final String run="12345678-1234-1234-1234-123456789012",id="12345678-1234-1234-1234-123456789013";
    final byte[] pcm={1,2,3,4};
    JSONObject event(String type)throws Exception{return new JSONObject().put("type","interview.playback."+type).put("runId",run).put("utteranceId",id);}
    JSONObject begin()throws Exception{return event("begin").put("format","pcm_s16le").put("sampleRate",24000).put("channels",1).put("byteCount",4).put("chunkCount",1).put("kind","question").put("text","확정 질문").put("sha256",ByteString.of(MessageDigest.getInstance("SHA-256").digest(pcm)).hex());}
    JSONObject chunk()throws Exception{return event("chunk").put("sequence",0).put("audio",ByteString.of(pcm).base64());}
    @Test public void onlyCommitReturnsVerifiedAudio()throws Exception{InterviewApprovedAudio a=new InterviewApprovedAudio(run);assertNull(a.accept(begin()));assertNull(a.accept(chunk()));InterviewApprovedAudio.Clip clip=a.accept(event("commit"));assertArrayEquals(pcm,clip.pcm);assertEquals("확정 질문",clip.text);assertNull(a.accept(begin()));assertNull(a.accept(event("commit")));}
    @Test(expected=IllegalArgumentException.class)public void wrongRunRejected()throws Exception{new InterviewApprovedAudio(run).accept(begin().put("runId",id));}
    @Test(expected=IllegalArgumentException.class)public void missingChunkRejected()throws Exception{InterviewApprovedAudio a=new InterviewApprovedAudio(run);a.accept(begin());a.accept(event("commit"));}
    @Test(expected=IllegalArgumentException.class)public void duplicateChunkRejected()throws Exception{InterviewApprovedAudio a=new InterviewApprovedAudio(run);a.accept(begin());a.accept(chunk());a.accept(chunk());}
    @Test(expected=IllegalArgumentException.class)public void corruptHashRejected()throws Exception{InterviewApprovedAudio a=new InterviewApprovedAudio(run);a.accept(begin().put("sha256",new String(new char[64]).replace('\0','0')));a.accept(chunk());a.accept(event("commit"));}
    @Test(expected=IllegalArgumentException.class)public void overlapRejected()throws Exception{InterviewApprovedAudio a=new InterviewApprovedAudio(run);a.accept(begin());a.accept(begin().put("utteranceId","12345678-1234-1234-1234-123456789014"));}
    @Test public void cancellationRetiresLateChunks()throws Exception{InterviewApprovedAudio a=new InterviewApprovedAudio(run);a.accept(begin());a.accept(event("cancel"));assertNull(a.accept(chunk()));assertNull(a.accept(event("commit")));}
    @Test(expected=IllegalArgumentException.class)public void nonCanonicalBase64Rejected()throws Exception{InterviewApprovedAudio a=new InterviewApprovedAudio(run);a.accept(begin());a.accept(chunk().put("audio","AQIDBA"));}
    @Test(expected=IllegalArgumentException.class)public void booleanSizeRejected()throws Exception{new InterviewApprovedAudio(run).accept(begin().put("byteCount",true));}
    @Test(expected=IllegalArgumentException.class)public void oversizedManifestRejected()throws Exception{new InterviewApprovedAudio(run).accept(begin().put("byteCount",2880002));}
    @Test public void sendrecvWithDataChannelAccepted(){InterviewRemoteAudioGate.sdp("v=0\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\na=sendrecv\r\nm=application 9 UDP/DTLS/SCTP webrtc-datachannel\r\n");}
    @Test(expected=IllegalArgumentException.class)public void sendonlyRejected(){InterviewRemoteAudioGate.sdp("v=0\nm=audio 9 UDP/TLS/RTP/SAVPF 111\na=sendonly");}
    @Test(expected=IllegalArgumentException.class)public void duplicateDirectionRejected(){InterviewRemoteAudioGate.sdp("v=0\nm=audio 9 UDP/TLS/RTP/SAVPF 111\na=sendrecv\na=sendrecv");}
}

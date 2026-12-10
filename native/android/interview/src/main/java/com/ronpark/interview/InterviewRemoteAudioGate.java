package com.ronpark.interview;

import org.webrtc.*;

/** Receiver exists and is disabled with zero gain BEFORE createOffer. */
final class InterviewRemoteAudioGate {
    final RtpTransceiver transceiver;final RtpReceiver receiver;final AudioTrack remote;final AudioTrack student;String mid;
    InterviewRemoteAudioGate(RtpTransceiver t,AudioTrack student){transceiver=t;receiver=t.getReceiver();this.student=student;
        if(!(receiver.track() instanceof AudioTrack)||receiver.track()==student)throw new IllegalStateException();remote=(AudioTrack)receiver.track();silence(remote);validate(false,false);
    }
    static void silence(AudioTrack track){track.setEnabled(false);track.setVolume(0);}
    synchronized void observe(RtpReceiver r){if(r.track() instanceof AudioTrack&&r.track()!=student)silence((AudioTrack)r.track());if(!r.id().equals(receiver.id())||r.track()==null||!r.track().id().equals(remote.id()))throw new IllegalStateException();validate(false,false);}
    synchronized void validate(boolean bind,boolean negotiated){
        if(transceiver.getDirection()!=RtpTransceiver.RtpTransceiverDirection.SEND_RECV||transceiver.getSender().track()==null||!transceiver.getSender().track().id().equals(student.id())||!remote.id().equals(receiver.track().id()))throw new IllegalStateException();
        if(remote.enabled()){silence(remote);throw new IllegalStateException();}remote.setVolume(0);
        if(bind){String candidate=transceiver.getMid();if(candidate==null||candidate.isEmpty()||mid!=null&&!mid.equals(candidate))throw new IllegalStateException();mid=candidate;}
        if(negotiated&&transceiver.getCurrentDirection()!=RtpTransceiver.RtpTransceiverDirection.SEND_RECV)throw new IllegalStateException();
    }
    static void sdp(String s){
        if(s==null||s.length()>240000||s.indexOf(0)>=0)throw new IllegalArgumentException();String[] lines=s.trim().split("\\r\\n|\\r|\\n");if(!lines[0].trim().equals("v=0"))throw new IllegalArgumentException();
        String inherited="sendrecv",direction=inherited;boolean media=false,audio=false,active=false,seen=false;int count=0;
        for(String raw:lines){String line=raw.trim();if(line.startsWith("m=")){
            if(media&&audio&&active){if(!direction.equals("sendrecv"))throw new IllegalArgumentException();count++;}
            String[] f=line.substring(2).split("\\s+");if(f.length<4||!f[1].matches("[0-9]+")||Long.parseLong(f[1])>65535)throw new IllegalArgumentException();media=true;audio=f[0].equals("audio");active=!f[1].matches("0+");direction=inherited;seen=false;
        }else if(line.matches("a=(sendrecv|sendonly|recvonly|inactive)")){if(seen)throw new IllegalArgumentException();seen=true;direction=line.substring(2);if(!media)inherited=direction;}}
        if(media&&audio&&active){if(!direction.equals("sendrecv"))throw new IllegalArgumentException();count++;}if(count!=1)throw new IllegalArgumentException();
    }
}

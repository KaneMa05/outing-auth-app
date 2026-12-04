package com.ronpark.interview;
import android.content.Context;
import android.view.ViewGroup;
import android.view.View;
import android.graphics.*;
import org.webrtc.*;

/** Preview frames never enter a PeerConnection, recorder, file, or upload. */
final class InterviewCamera {
    private VideoSink recording,readiness;private volatile int generation;private volatile int observedGeneration=-1;
    boolean hasFrame(){return track!=null&&observedGeneration==generation;}
    private VideoSink framing;
    void framing(VideoSink sink){if(track==null&&sink!=null)throw new IllegalStateException();if(track!=null&&framing!=null)track.removeSink(framing);framing=sink;if(track!=null&&sink!=null)track.addSink(sink);}
    void recording(VideoSink sink){if(track==null)throw new IllegalStateException();if(recording!=null)track.removeSink(recording);recording=sink;if(sink!=null)track.addSink(sink);}
    private EglBase egl;private PeerConnectionFactory factory;private VideoSource source;private VideoTrack track;private CameraVideoCapturer capturer;private SurfaceTextureHelper helper;private SurfaceViewRenderer renderer;private View mask;
    void start(Context context,ViewGroup parent) throws Exception {
        stop();PeerConnectionFactory.initialize(PeerConnectionFactory.InitializationOptions.builder(context).createInitializationOptions());
        egl=EglBase.create();factory=PeerConnectionFactory.builder().createPeerConnectionFactory();
        Camera2Enumerator cameras=new Camera2Enumerator(context);String id=null;for(String name:cameras.getDeviceNames())if(cameras.isFrontFacing(name)){id=name;break;}if(id==null&&cameras.getDeviceNames().length>0)id=cameras.getDeviceNames()[0];if(id==null)throw new IllegalStateException();
        capturer=cameras.createCapturer(id,null);source=factory.createVideoSource(false);helper=SurfaceTextureHelper.create("InterviewPreview",egl.getEglBaseContext());capturer.initialize(helper,context,source.getCapturerObserver());
        track=factory.createVideoTrack("preview-only",source);final int ticket=++generation;readiness=frame->{if(generation==ticket)observedGeneration=ticket;};track.addSink(readiness);renderer=new SurfaceViewRenderer(context);renderer.init(egl.getEglBaseContext(),null);renderer.setMirror(cameras.isFrontFacing(id));renderer.setScalingType(RendererCommon.ScalingType.SCALE_ASPECT_FILL);track.addSink(renderer);attach(parent);capturer.startCapture(640,480,15);
    }
    void attach(ViewGroup parent){if(renderer==null)return;if(mask!=null&&mask.getParent() instanceof ViewGroup)((ViewGroup)mask.getParent()).removeView(mask);if(renderer.getParent() instanceof ViewGroup)((ViewGroup)renderer.getParent()).removeView(renderer);parent.addView(renderer,0,new ViewGroup.LayoutParams(-1,-1));
        // A foreground mask also rounds SurfaceView previews on older Android devices.
        mask=new View(parent.getContext()){
            final Paint paint=new Paint(Paint.ANTI_ALIAS_FLAG);final Path path=new Path();
            protected void onDraw(Canvas canvas){float radius=Math.min(getWidth()/4f,18*getResources().getDisplayMetrics().density);path.reset();path.setFillType(Path.FillType.EVEN_ODD);path.addRect(0,0,getWidth(),getHeight(),Path.Direction.CW);path.addRoundRect(new RectF(0,0,getWidth(),getHeight()),radius,radius,Path.Direction.CW);paint.setColor(Color.rgb(246,248,250));canvas.drawPath(path,paint);}
        };parent.addView(mask,1,new ViewGroup.LayoutParams(-1,-1));
    }
    void stop(){generation++;observedGeneration=-1;framing(null);if(track!=null&&readiness!=null)track.removeSink(readiness);readiness=null;if(track!=null&&recording!=null)track.removeSink(recording);recording=null;if(capturer!=null){try{capturer.stopCapture();}catch(Exception ignored){}capturer.dispose();capturer=null;}if(track!=null){if(renderer!=null)track.removeSink(renderer);track.dispose();track=null;}if(renderer!=null){if(renderer.getParent() instanceof ViewGroup)((ViewGroup)renderer.getParent()).removeView(renderer);renderer.release();renderer=null;}if(source!=null){source.dispose();source=null;}if(helper!=null){helper.dispose();helper=null;}if(factory!=null){factory.dispose();factory=null;}if(egl!=null){egl.release();egl=null;}}
}

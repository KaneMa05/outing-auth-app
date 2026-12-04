package com.ronpark.interview;

import android.graphics.*;
import android.os.*;
import com.google.android.gms.tasks.*;
import com.google.mlkit.vision.common.InputImage;
import com.google.mlkit.vision.face.*;
import com.google.mlkit.vision.pose.*;
import com.google.mlkit.vision.pose.defaults.PoseDetectorOptions;
import java.nio.ByteBuffer;
import java.util.List;
import java.util.concurrent.atomic.AtomicBoolean;
import org.webrtc.*;

/** Preview frames are inspected locally, in memory; no image is saved or uploaded. */
final class InterviewPreparationFraming implements VideoSink {
    interface Listener {void observation(int count,InterviewPreparationPolicy.Bounds face,float[] shoulders,InterviewPreparationPolicy.Bounds torso);void failed();}
    final FaceDetector faces=FaceDetection.getClient(new FaceDetectorOptions.Builder().setPerformanceMode(FaceDetectorOptions.PERFORMANCE_MODE_FAST).build());
    final PoseDetector poses=PoseDetection.getClient(new PoseDetectorOptions.Builder().setDetectorMode(PoseDetectorOptions.STREAM_MODE).build());
    final AtomicBoolean busy=new AtomicBoolean();final Listener listener;volatile boolean stopped;long previous;
    InterviewPreparationFraming(Listener listener){this.listener=listener;}
    @Override public void onFrame(VideoFrame frame){
        long now=SystemClock.elapsedRealtime();if(stopped||now-previous<200||!busy.compareAndSet(false,true))return;previous=now;
        try{VideoFrame.I420Buffer pixels=frame.getBuffer().toI420();int w=pixels.getWidth(),h=pixels.getHeight();byte[] nv21=new byte[w*h*3/2];
            try{copy(pixels.getDataY(),pixels.getStrideY(),nv21,0,w,h,1);ByteBuffer u=pixels.getDataU(),v=pixels.getDataV();for(int y=0;y<h/2;y++)for(int x=0;x<w/2;x++){int i=w*h+(y*w/2+x)*2;nv21[i]=v.get(y*pixels.getStrideV()+x);nv21[i+1]=u.get(y*pixels.getStrideU()+x);}}finally{pixels.release();}
            int rotation=frame.getRotation(),width=rotation%180==0?w:h,height=rotation%180==0?h:w;
            InputImage image=InputImage.fromByteArray(nv21,w,h,rotation,ImageFormat.NV21);Task<List<Face>> face=faces.process(image);Task<Pose> pose=poses.process(image);
            Tasks.whenAllComplete(face,pose).addOnCompleteListener(done->{busy.set(false);if(stopped)return;if(!face.isSuccessful()||!pose.isSuccessful()){listener.failed();return;}
                List<Face> found=face.getResult();InterviewPreparationPolicy.Bounds bounds=null;if(found.size()==1){Rect r=found.get(0).getBoundingBox();float[] a=point(r.left,r.top,width,height),b=point(r.right,r.bottom,width,height);bounds=new InterviewPreparationPolicy.Bounds(Math.min(a[0],b[0]),a[1],Math.max(a[0],b[0]),b[1]);}
                Pose value=pose.getResult();PoseLandmark left=value.getPoseLandmark(PoseLandmark.LEFT_SHOULDER),right=value.getPoseLandmark(PoseLandmark.RIGHT_SHOULDER),hipL=value.getPoseLandmark(PoseLandmark.LEFT_HIP),hipR=value.getPoseLandmark(PoseLandmark.RIGHT_HIP);float[] shoulders=null;InterviewPreparationPolicy.Bounds torso=null;
                if(confident(left)&&confident(right)){float[] l=point(left.getPosition().x,left.getPosition().y,width,height),r=point(right.getPosition().x,right.getPosition().y,width,height);shoulders=new float[]{l[0],l[1],r[0],r[1]};if(confident(hipL)&&confident(hipR)){float[] hl=point(hipL.getPosition().x,hipL.getPosition().y,width,height),hr=point(hipR.getPosition().x,hipR.getPosition().y,width,height);torso=new InterviewPreparationPolicy.Bounds(Math.min(Math.min(l[0],r[0]),Math.min(hl[0],hr[0])),Math.min(l[1],r[1]),Math.max(Math.max(l[0],r[0]),Math.max(hl[0],hr[0])),Math.max(hl[1],hr[1]));}}
                listener.observation(found.size(),bounds,shoulders,torso);
            });
        }catch(Exception e){busy.set(false);if(!stopped)new Handler(Looper.getMainLooper()).post(listener::failed);}
    }
    static boolean confident(PoseLandmark point){return point!=null&&point.getInFrameLikelihood()>=.65f;}
    /** Mirror and crop exactly like the portrait aspect-fill preview. */
    static float[] point(float x,float y,int width,int height){float scale=Math.max(.75f/width,1f/height);return new float[]{1-(x*scale-(width*scale-.75f)/2)/.75f,y*scale-(height*scale-1)/2};}
    static void copy(ByteBuffer source,int stride,byte[] target,int offset,int width,int height,int pixelStride){for(int y=0;y<height;y++)for(int x=0;x<width;x++)target[offset+y*width+x]=source.get(y*stride+x*pixelStride);}
    void stop(){stopped=true;faces.close();poses.close();}
}

package com.ronpark.interview;

/** Same normalized face/torso guide, two-second hold and freshness as iOS. */
final class InterviewPreparationPolicy {
    static final class Bounds {
        final float left,top,right,bottom;
        Bounds(float left,float top,float right,float bottom){this.left=left;this.top=top;this.right=right;this.bottom=bottom;}
        boolean inside(float left,float top,float right,float bottom){return this.left>=left&&this.top>=top&&this.right<=right&&this.bottom<=bottom;}
    }
    private long stableSince=-1,lastFrame=-1;
    String hint="카메라를 켜고 상반신을 테두리에 맞춰주세요.";
    void reset(){stableSince=lastFrame=-1;hint="카메라를 켜고 상반신을 테두리에 맞춰주세요.";}
    void observe(int faces,Bounds face,float[] shoulders,Bounds torso,long now){
        if(lastFrame<0||now-lastFrame>=750)stableSince=-1;lastFrame=now;
        String problem=null;
        if(faces==0)problem="얼굴이 잘 보이도록 정면을 바라봐주세요.";
        else if(faces!=1)problem="화면에는 본인 한 명만 나오게 해주세요.";
        else if(face==null||face.right-face.left<.10f||face.bottom-face.top<.10f)problem="카메라에 조금 더 가까이 앉아주세요.";
        else if(!face.inside(.27f,.06f,.73f,.44f))problem="얼굴을 테두리의 머리 부분에 맞춰주세요.";
        else if(shoulders==null||shoulders.length!=4)problem="양쪽 어깨와 상반신이 잘 보이도록 기기를 조금 멀리 두세요.";
        else if(shoulders[0]<.08f||shoulders[0]>.92f||shoulders[2]<.08f||shoulders[2]>.92f||shoulders[1]<.34f||shoulders[1]>.97f||shoulders[3]<.34f||shoulders[3]>.97f||Math.abs(shoulders[0]-shoulders[2])<.22f)problem="양쪽 어깨가 테두리 안에 보이도록 위치를 조정해주세요.";
        else if(face.bottom>Math.min(shoulders[1],shoulders[3])+.04f)problem="카메라를 정면에 두고 얼굴과 어깨가 함께 보이게 해주세요.";
        else if(torso==null)problem="조명을 밝히고 상반신 전체가 보이게 해주세요.";
        else if(torso.left<-.02f||torso.right>1.02f||torso.bottom>.98f||torso.bottom<Math.max(shoulders[1],shoulders[3])+.16f)problem="기기를 조금 멀리 두어 허리까지 화면에 들어오게 해주세요.";
        if(problem!=null){stableSince=-1;hint=problem;return;}
        if(stableSince<0)stableSince=now;hint="좋습니다. 이 자세를 2초간 유지해주세요.";
    }
    boolean ready(long now){return stableSince>=0&&lastFrame>=0&&now-stableSince>=2000&&now-lastFrame<750;}
    float progress(long now){return stableSince<0||lastFrame<0||now-lastFrame>=750?0:Math.min(1,Math.max(0,(now-stableSince)/2000f));}
}

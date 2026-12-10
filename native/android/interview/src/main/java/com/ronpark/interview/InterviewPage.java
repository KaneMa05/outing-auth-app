package com.ronpark.interview;

import android.graphics.*;
import android.graphics.drawable.GradientDrawable;
import android.view.*;
import android.widget.*;

/** Shared native iPhone-style navigation, type, cards and disclosure treatment. */
abstract class InterviewPage extends LinearLayout {
    final InterviewActivity host;final int teal=0xff087d73,ink=0xff142b42,secondary=0xff65778a,paper=0xfff6f8fa;
    interface Content {void build(LinearLayout target);}
    InterviewPage(InterviewActivity host){super(host);this.host=host;setOrientation(VERTICAL);setBackgroundColor(paper);
        LinearLayout nav=row();nav.setPadding(dp(12),0,dp(12),0);nav.setGravity(Gravity.CENTER_VERTICAL);addView(nav,new LayoutParams(-1,dp(48)));
        TextView back=text("돌아가기",15,teal,false);back.setGravity(Gravity.CENTER_VERTICAL);back.setContentDescription("돌아가기");back.setOnClickListener(v->host.back());nav.addView(back,new LayoutParams(dp(80),-1));
        TextView title=text("모의면접",17,ink,true);title.setGravity(Gravity.CENTER);nav.addView(title,new LayoutParams(0,-1,1));nav.addView(new View(host),new LayoutParams(dp(80),-1));
        setOnApplyWindowInsetsListener((v,insets)->{setPadding(insets.getSystemWindowInsetLeft(),insets.getSystemWindowInsetTop(),insets.getSystemWindowInsetRight(),insets.getSystemWindowInsetBottom());return insets;});requestApplyInsets();
    }
    int dp(float v){return host.dp(v);}
    LinearLayout row(){LinearLayout view=new LinearLayout(host);view.setOrientation(HORIZONTAL);view.setGravity(Gravity.CENTER_VERTICAL);return view;}
    LinearLayout column(){LinearLayout view=new LinearLayout(host);view.setOrientation(VERTICAL);return view;}
    TextView text(String value,int size,int color,boolean bold){TextView t=new TextView(host);t.setText(value);t.setTextSize(size);t.setTextColor(color);t.setIncludeFontPadding(false);t.setLineSpacing(dp(size>=14?4:2),1);if(bold)t.setTypeface(null,Typeface.BOLD);return t;}
    GradientDrawable background(int color,int radius){GradientDrawable shape=new GradientDrawable();shape.setColor(color);shape.setCornerRadius(dp(radius));return shape;}
    void add(LinearLayout parent,View view,int top){LayoutParams lp=new LayoutParams(-1,-2);lp.topMargin=dp(top);parent.addView(view,lp);}
    LinearLayout card(LinearLayout parent,int padding,int radius,int color,int top){LinearLayout view=column();view.setPadding(dp(padding),dp(padding),dp(padding),dp(padding));view.setBackground(background(color,radius));add(parent,view,top);return view;}
    Button action(LinearLayout parent,String label,boolean primary,Runnable work,int top){Button b=new Button(host);b.setText(label);b.setAllCaps(false);b.setTextSize(16);b.setTypeface(null,Typeface.BOLD);b.setTextColor(primary?0xffffffff:teal);b.setBackground(background(primary?teal:0xffffffff,16));b.setMinHeight(dp(48));b.setPadding(dp(12),dp(10),dp(12),dp(10));b.setOnClickListener(v->work.run());add(parent,b,top);return b;}
    LinearLayout scroll(){ScrollView scroll=new ScrollView(host);scroll.setFillViewport(true);LinearLayout body=column();body.setPadding(dp(24),dp(20),dp(24),dp(24));scroll.addView(body,new ScrollView.LayoutParams(-1,-2));addView(scroll,new LayoutParams(-1,0,1));return body;}
    void disclosure(LinearLayout parent,String label,String key,Content content){
        LinearLayout group=column(),heading=row(),detail=column();TextView title=text(label,15,ink,false),chevron=text("›",22,teal,false);heading.addView(title,new LayoutParams(0,-2,1));heading.addView(chevron,new LayoutParams(dp(24),-2));heading.setMinimumHeight(dp(44));heading.setContentDescription(label);group.addView(heading,new LayoutParams(-1,-2));group.addView(detail,new LayoutParams(-1,-2));add(parent,group,0);
        final boolean[] built={false};Runnable refresh=()->{boolean expanded=Boolean.TRUE.equals(host.feedbackExpanded.get(host.runId+"/"+key));if(expanded&&!built[0]){content.build(detail);built[0]=true;}detail.setVisibility(expanded?VISIBLE:GONE);chevron.setRotation(expanded?90:0);heading.setContentDescription(label+(expanded?" · 펼침":" · 접힘"));};
        heading.setOnClickListener(v->{String id=host.runId+"/"+key;host.feedbackExpanded.put(id,!Boolean.TRUE.equals(host.feedbackExpanded.get(id)));refresh.run();});refresh.run();
    }
}

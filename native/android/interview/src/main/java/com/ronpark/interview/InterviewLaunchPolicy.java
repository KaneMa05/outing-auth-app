package com.ronpark.interview;
import java.net.URI;
final class InterviewLaunchPolicy {
    static boolean valid(String raw){try{URI link=new URI(raw);return "ronpark-study".equals(link.getScheme())&&"interview".equals(link.getRawAuthority())&&"/start".equals(link.getRawPath())&&link.getRawFragment()==null&&link.getRawQuery()!=null&&link.getRawQuery().matches("code=[A-Za-z0-9_-]{43}(?:&aiDataConsent=true|&entry=records)?");}catch(Exception error){return false;}}
}

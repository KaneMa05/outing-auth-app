package com.ronpark.interview;
import org.junit.Test;
import org.json.JSONObject;
import org.json.JSONArray;
import java.util.*;
import static org.junit.Assert.*;

public class InterviewPracticeSpecialtyTracksTest {
    @Test public void allRegisteredTracksFollowTheExistingEnrollmentPolicy(){
        List<String> tracks=InterviewPracticeQuestion.TRACKS,specialties=tracks.subList(5,tracks.size()-1);
        assertEquals(19,tracks.size());
        for(String selected:tracks)for(String assigned:tracks){
            boolean expected=selected.equals(assigned)||(selected.equals("기타")&&specialties.contains(assigned))||(assigned.equals("기타")&&specialties.contains(selected));
            assertEquals(selected+"/"+assigned,expected,InterviewPracticeQuestion.trackMatches(selected,Arrays.asList(assigned)));
        }
        assertFalse(InterviewPracticeQuestion.trackMatches("forged",Collections.emptyList()));
        assertTrue(InterviewPracticeQuestion.trackMatches("중국어",Collections.emptyList()));
    }
    @Test public void fieldsAndRegionsRemainSelectableWithoutCrossingNamedSpecialties()throws Exception{
        InterviewPracticeQuestion q=new InterviewPracticeQuestion(new JSONObject().put("id","q").put("prompt","질문").put("category","job").put("tracks",new JSONArray().put("수사")).put("fieldIds",new JSONArray().put("special_operations")).put("regions",new JSONArray().put("본청")));
        assertTrue(q.matches("job","수사","special_operations","본청"));
        assertTrue(q.matches("job","기타","special_operations","본청"));
        assertFalse(q.matches("job","간부","special_operations","본청"));
        assertFalse(q.matches("job","수사","criminal_law_investigation","본청"));
        assertFalse(q.matches("job","수사","special_operations","서해"));
        assertTrue(InterviewPracticeQuestion.fieldAllowed("special_operations","수사"));
        assertTrue(InterviewPracticeQuestion.fieldAllowed("special_operations","간부"));
        assertTrue(InterviewPracticeQuestion.fieldAllowed("criminal_law_investigation","중국어"));
        assertTrue(InterviewPracticeQuestion.fieldAllowed("navigation","공채"));
        assertFalse(InterviewPracticeQuestion.fieldAllowed("coast_guard","forged"));
    }
    @Test public void everyRelatedFieldRemainsAvailableForEveryRegisteredTrack()throws Exception{
        String[] fields={"coast_guard","navigation","domestic_maritime_law","criminal_law_investigation","engineering_maintenance","international_maritime_law","marine_environment","vts_communications","rescue_diving","emergency_care","special_operations","it_security","future_catalog_field"};
        for(String track:InterviewPracticeQuestion.TRACKS)for(String field:fields){
            assertTrue(track+"/"+field,InterviewPracticeQuestion.fieldAllowed(field,track));
            InterviewPracticeQuestion q=new InterviewPracticeQuestion(new JSONObject().put("id","q").put("prompt","질문").put("category","job").put("tracks",new JSONArray().put(track)).put("fieldIds",new JSONArray().put("coast_guard").put(field)));
            assertTrue(q.matches("job",track,field,""));
            assertFalse(q.matches("job",track,"unrelated_field",""));
        }
        assertFalse(InterviewPracticeQuestion.fieldAllowed("","공채"));
        assertFalse(InterviewPracticeQuestion.fieldAllowed(null,"공채"));
    }
}

const corsHeaders = {
  "Access-Control-Allow-Origin": "https://cfcddbfbb-bot.github.io",
  "Access-Control-Allow-Headers": "content-type, apikey, x-client-info, authorization",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Vary": "Origin",
};
const json = (data: unknown, status=200) => new Response(JSON.stringify(data), {
  status, headers: {...corsHeaders,"Content-Type":"application/json","Cache-Control":"no-store"}
});
const enc = new TextEncoder();
const hash = async (value:string) => Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",enc.encode(value)))).map(x=>x.toString(16).padStart(2,"0")).join("");
const uuid = () => crypto.randomUUID();
const validId = (v:unknown) => typeof v==="string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(v);
Deno.serve(async req => {
 if(req.method==="OPTIONS") return new Response("ok",{headers:corsHeaders});
 if(req.method!=="POST") return json({error:"METHOD_NOT_ALLOWED"},405);
 const origin=req.headers.get("origin");
 if(origin && origin!=="https://cfcddbfbb-bot.github.io") return json({error:"ORIGIN_NOT_ALLOWED"},403);
 try {
  const url=Deno.env.get("SUPABASE_URL"), key=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if(!url||!key) return json({error:"SERVER_CONFIGURATION_ERROR"},500);
  const rest=async(path:string,init:RequestInit={})=>fetch(url+"/rest/v1/"+path,{...init,headers:{apikey:key,Authorization:"Bearer "+key,"Content-Type":"application/json",Prefer:"return=representation",...(init.headers||{})}});
  const body=await req.json();
  if(!body || typeof body.action!=="string") return json({error:"INVALID_REQUEST"},400);
  if(body.action==="list_exams") {
   const r=await rest("exams?is_active=eq.true&archived_at=is.null&select=id,title,description,course_name,starts_at,ends_at,duration_minutes,max_attempts,pass_score&order=starts_at.asc");
   const rows=await r.json();if(!r.ok)return json({error:"EXAMS_UNAVAILABLE"},502);
   const now=Date.now();
   return json({success:true,exams:rows.filter((x:any)=>now<Date.parse(x.ends_at))});
  }
  if(body.action==="start") {
   const examId=body.exam_id, name=typeof body.full_name==="string"?body.full_name.trim().replace(/\\s+/g," "):"", code=typeof body.code==="string"?body.code.trim().toUpperCase():"";
   if(!validId(examId)||name.length<2||name.length>180||!code||code.length>100) return json({error:"INVALID_INPUT"},400);
   const rawToken=uuid()+"."+uuid(), tokenHash=await hash(rawToken), codeHash=await hash(code);
   const r=await rest("rpc/yadino_start_attempt",{method:"POST",body:JSON.stringify({
    p_exam_id:examId,p_full_name:name,p_code_hash:codeHash,p_token_hash:tokenHash
   })});
   const data=await r.json().catch(()=>({}));
   if(!r.ok) {
    const message=String(data.message||data.details||"");
    const known=["EXAM_CLOSED","INVALID_OR_USED_CODE","ATTEMPT_LIMIT_REACHED","NO_QUESTIONS","EXAM_NOT_FOUND","INVALID_INPUT"];
    const codeName=known.find(x=>message.includes(x));
    const status=codeName==="EXAM_NOT_FOUND"?404:codeName==="INVALID_INPUT"?400:codeName?409:502;
    return json({error:codeName||"ATTEMPT_START_FAILED"},status);
   }
   if(!data || data.success!==true || !validId(data.attempt_id) || !Array.isArray(data.questions))
    return json({error:"ATTEMPT_START_FAILED"},502);
   return json({success:true,token:rawToken,attempt_id:data.attempt_id,exam:data.exam,questions:data.questions},201);
  }
  if(body.action==="record_violation") {
   const token=typeof body.token==="string"?body.token:"",attemptId=body.attempt_id;
   const eventType=typeof body.event_type==="string"?body.event_type:"";
   const eventId=typeof body.client_event_id==="string"?body.client_event_id:"";
   if(token.length<20||token.length>200||!validId(attemptId)||!["visibilitychange","blur","pagehide"].includes(eventType)||eventId.length<8||eventId.length>200)
    return json({error:"INVALID_VIOLATION"},400);
   const r=await rest("rpc/yadino_record_violation",{method:"POST",body:JSON.stringify({
    p_attempt_id:attemptId,p_token_hash:await hash(token),p_violation_type:eventType,p_client_event_id:eventId
   })});
   const data=await r.json().catch(()=>({}));
   if(!r.ok)return json({error:String(data.message||"VIOLATION_RECORD_FAILED").includes("SESSION_EXPIRED")?"SESSION_EXPIRED":"VIOLATION_RECORD_FAILED"},r.status===401?401:409);
   return json(data);
  }
  if(body.action==="submit") {
   const token=typeof body.token==="string"?body.token:"", attemptId=body.attempt_id;
   if(token.length<20||token.length>200||!validId(attemptId)||!Array.isArray(body.answers)||body.answers.length>500)
    return json({error:"INVALID_SUBMISSION"},400);
   const answers=body.answers.map((a:any)=>({
    question_id:a?.question_id,selected_option:a?.selected_option
   }));
   if(answers.some((a:any)=>!validId(a.question_id)||!Number.isInteger(a.selected_option)||a.selected_option<0||a.selected_option>5))
    return json({error:"INVALID_ANSWER"},400);
   const r=await rest("rpc/yadino_submit_attempt",{method:"POST",body:JSON.stringify({
    p_attempt_id:attemptId,p_token_hash:await hash(token),p_answers:answers
   })});
   const data=await r.json().catch(()=>({}));
   if(!r.ok) {
    const message=String(data.message||data.details||"");
    const known=["SESSION_EXPIRED","ATTEMPT_NOT_ACTIVE","TIME_EXPIRED","ANSWER_SET_INCOMPLETE","INVALID_ANSWER","INVALID_SUBMISSION","EXAM_NOT_FOUND"];
    const codeName=known.find(x=>message.includes(x));
    const status=codeName==="SESSION_EXPIRED"?401:codeName==="ATTEMPT_NOT_ACTIVE"?403:codeName==="TIME_EXPIRED"?409:codeName?400:502;
    return json({error:codeName||"SUBMISSION_FAILED"},status);
   }
   if(!data||data.success!==true) return json({error:"SUBMISSION_FAILED"},502);
   return json(data);
  }
  if(body.action==="verify_certificate"){
   const token=typeof body.public_token==="string"?body.public_token.trim():"";
   if(!token||token.length>100)return json({error:"INVALID_TOKEN"},400);
   const isPublicToken=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(token);
   const isCertificateNumber=/^YDN-[0-9]{4}-[A-Z0-9]{6,16}$/i.test(token);
   if(!isPublicToken&&!isCertificateNumber)return json({error:"INVALID_TOKEN"},400);
   const lookup=isPublicToken?"public_token=eq."+encodeURIComponent(token):"certificate_number=eq."+encodeURIComponent(token.toUpperCase());
   const r=await rest("yadino_issued_certificates?"+lookup+"&select=certificate_number,status,issued_at,attempt_id");
   const rows=await r.json();if(!r.ok)return json({error:"CERTIFICATE_LOOKUP_FAILED"},502);
   if(!rows.length)return json({found:false});
   const a=await rest("yadino_student_attempts?id=eq."+rows[0].attempt_id+"&select=participant_id,exam_id");
   const ar=await a.json();if(!a.ok||!ar.length)return json({error:"CERTIFICATE_LOOKUP_FAILED"},502);
   const p=await rest("yadino_participants?id=eq."+ar[0].participant_id+"&select=full_name");
   const pr=await p.json();if(!p.ok)return json({error:"CERTIFICATE_LOOKUP_FAILED"},502);
   const e=await rest("exams?id=eq."+ar[0].exam_id+"&select=course_name,title");
   const erows=await e.json();if(!e.ok)return json({error:"CERTIFICATE_LOOKUP_FAILED"},502);
   return json({found:true,valid:rows[0].status==="valid",certificate_number:rows[0].certificate_number,
    student_name:pr[0]?.full_name,course_name:erows[0]?.course_name||erows[0]?.title,issued_at:rows[0].issued_at});
  }
  return json({error:"UNKNOWN_ACTION"},400);
 } catch { return json({error:"INTERNAL_ERROR"},500); }
});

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
  const url=Deno.env.get("SUPABASE_URL")!, key=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  if(!url||!key) return json({error:"SERVER_CONFIGURATION_ERROR"},500);
  const rest=async(path:string,init:RequestInit={})=>fetch(url+"/rest/v1/"+path,{...init,headers:{apikey:key,Authorization:"Bearer "+key,"Content-Type":"application/json",Prefer:"return=representation",...(init.headers||{})}});
  const body=await req.json();
  if(body.action==="list_exams") {
   const r=await rest("exams?is_active=eq.true&archived_at=is.null&select=id,title,description,course_name,starts_at,ends_at,duration_minutes,max_attempts,pass_score&order=starts_at.asc");
   const rows=await r.json();if(!r.ok)return json({error:"EXAMS_UNAVAILABLE"},502);
   const now=Date.now();
   return json({success:true,exams:rows.filter((x:any)=>now<Date.parse(x.ends_at))});
  }
  if(body.action==="start") {
   const examId=body.exam_id, name=typeof body.full_name==="string"?body.full_name.trim().replace(/\s+/g," "):"", code=typeof body.code==="string"?body.code.trim().toUpperCase():"";
   if(!validId(examId)||name.length<2||name.length>180||!code||code.length>100) return json({error:"INVALID_INPUT"},400);
   const er=await rest("exams?id=eq."+examId+"&is_active=eq.true&archived_at=is.null&select=id,title,course_name,starts_at,ends_at,duration_minutes,max_attempts,pass_score");
   const exams=await er.json(); if(!er.ok||!exams.length) return json({error:"EXAM_NOT_FOUND"},404);
   const exam=exams[0], now=Date.now();
   if(now<Date.parse(exam.starts_at)||now>=Date.parse(exam.ends_at)) return json({error:"EXAM_CLOSED"},403);
   const ch=await hash(code);
   const cr=await rest("exam_access_codes?exam_id=eq."+examId+"&code_hash=eq."+ch+"&status=eq.unused&select=id");
   const codes=await cr.json(); if(!cr.ok||!codes.length) return json({error:"INVALID_OR_USED_CODE"},403);
   const claim=await rest("exam_access_codes?id=eq."+codes[0].id+"&status=eq.unused",{method:"PATCH",body:JSON.stringify({status:"used",student_full_name:name,used_at:new Date().toISOString()})});
   const claimed=await claim.json(); if(!claim.ok||!claimed.length) return json({error:"CODE_ALREADY_USED"},409);
   const normalized=name.toLocaleLowerCase("fa").normalize("NFKC");
   let pr=await rest("yadino_participants?normalized_name=eq."+encodeURIComponent(normalized)+"&select=id");
   let participants=await pr.json(), participantId=participants[0]?.id;
   if(!participantId){pr=await rest("yadino_participants",{method:"POST",body:JSON.stringify({full_name:name,normalized_name:normalized})});participants=await pr.json();if(!pr.ok)return json({error:"PARTICIPANT_CREATE_FAILED"},502);participantId=participants[0].id;}
   const prior=await rest("yadino_student_attempts?exam_id=eq."+examId+"&participant_id=eq."+participantId+"&select=id");
   const priorRows=await prior.json(); if(!prior.ok||priorRows.length>=exam.max_attempts)return json({error:"ATTEMPT_LIMIT_REACHED"},403);
   const rawToken=uuid()+"."+uuid(), tokenHash=await hash(rawToken), expiresAt=new Date(Math.min(Date.now()+24*3600000,Date.parse(exam.ends_at)+24*3600000)).toISOString();
   const sr=await rest("yadino_student_sessions",{method:"POST",body:JSON.stringify({participant_id:participantId,exam_id:examId,token_hash:tokenHash,expires_at:expiresAt})});
   const sessions=await sr.json();if(!sr.ok)return json({error:"SESSION_CREATE_FAILED"},502);
   const ar=await rest("yadino_student_attempts",{method:"POST",body:JSON.stringify({exam_id:examId,participant_id:participantId,access_code_id:codes[0].id,session_id:sessions[0].id,attempt_number:priorRows.length+1})});
   const attempts=await ar.json();if(!ar.ok)return json({error:"ATTEMPT_CREATE_FAILED"},502);
   await rest("exam_access_codes?id=eq."+codes[0].id,{method:"PATCH",body:JSON.stringify({student_attempt_id:attempts[0].id,attempt_id:attempts[0].id})});
   const qr=await rest("questions?exam_id=eq."+examId+"&select=id,question_text,options,sort_order&order=sort_order.asc");
   const questions=await qr.json();if(!qr.ok||!questions.length)return json({error:"NO_QUESTIONS"},409);
   return json({success:true,token:rawToken,attempt_id:attempts[0].id,exam:{title:exam.title,course_name:exam.course_name,duration_minutes:exam.duration_minutes,ends_at:exam.ends_at},questions},201);
  }
  if(body.action==="submit") {
   const token=typeof body.token==="string"?body.token:"", attemptId=body.attempt_id;
   if(!token||!validId(attemptId)||!Array.isArray(body.answers))return json({error:"INVALID_SUBMISSION"},400);
   const sh=await hash(token), ss=await rest("yadino_student_sessions?token_hash=eq."+sh+"&revoked_at=is.null&expires_at=gt."+encodeURIComponent(new Date().toISOString())+"&select=id,exam_id,participant_id");
   const sessions=await ss.json();if(!ss.ok||!sessions.length)return json({error:"SESSION_EXPIRED"},401);
   const session=sessions[0], at=await rest("yadino_student_attempts?id=eq."+attemptId+"&session_id=eq."+session.id+"&status=eq.in_progress&select=id,exam_id,started_at");
   const attempts=await at.json();if(!at.ok||!attempts.length||attempts[0].exam_id!==session.exam_id)return json({error:"ATTEMPT_NOT_ACTIVE"},403);
   const exr=await rest("exams?id=eq."+session.exam_id+"&select=ends_at,duration_minutes,pass_score,course_name");
   const exs=await exr.json();if(!exs.length)return json({error:"EXAM_NOT_FOUND"},404);
   const exam=exs[0], deadline=Math.min(Date.parse(attempts[0].started_at)+exam.duration_minutes*60000,Date.parse(exam.ends_at));
   if(Date.now()>deadline+30000)return json({error:"TIME_EXPIRED"},403);
   const qr=await rest("questions?exam_id=eq."+session.exam_id+"&select=id,correct_option");
   const questions=await qr.json();if(!qr.ok||!questions.length)return json({error:"NO_QUESTIONS"},409);
   const map=new Map(questions.map((q:any)=>[q.id,q.correct_option]));
   const answerRows=body.answers.filter((a:any)=>validId(a.question_id)&&map.has(a.question_id)&&Number.isInteger(a.selected_option)&&a.selected_option>=0&&a.selected_option<6).map((a:any)=>({attempt_id:attemptId,question_id:a.question_id,selected_option:a.selected_option}));
   if(answerRows.length!==questions.length||new Set(answerRows.map((a:any)=>a.question_id)).size!==questions.length)return json({error:"ANSWER_SET_INCOMPLETE"},400);
   const correct=answerRows.filter((a:any)=>map.get(a.question_id)===a.selected_option).length;
   const score=Math.round(correct/questions.length*100), passed=score>=exam.pass_score;
   const wr=await rest("yadino_student_answers",{method:"POST",body:JSON.stringify(answerRows)});
   if(!wr.ok)return json({error:"ANSWER_SAVE_FAILED"},502);
   const ur=await rest("yadino_student_attempts?id=eq."+attemptId+"&status=eq.in_progress",{method:"PATCH",body:JSON.stringify({status:"submitted",submitted_at:new Date().toISOString(),score,passed})});
   const updated=await ur.json();if(!ur.ok||!updated.length)return json({error:"SUBMISSION_SAVE_FAILED"},502);
   let certificate=null;
   if(passed){
    const countR=await rest("yadino_issued_certificates?select=id");
    const countRows=await countR.json();const number="YDN-"+new Date().getUTCFullYear()+"-"+String((countRows.length||0)+1).padStart(5,"0");
    const certR=await rest("yadino_issued_certificates",{method:"POST",body:JSON.stringify({attempt_id:attemptId,certificate_number:number})});
    const certs=await certR.json();if(certR.ok&&certs.length)certificate=certs[0];
   }
   await rest("yadino_student_sessions?id=eq."+session.id,{method:"PATCH",body:JSON.stringify({revoked_at:new Date().toISOString()})});
   return json({success:true,score,passed,certificate});
  }
  if(body.action==="verify_certificate"){
   const token=typeof body.public_token==="string"?body.public_token:"";
   if(!token)return json({error:"INVALID_TOKEN"},400);
   const r=await rest("yadino_issued_certificates?public_token=eq."+encodeURIComponent(token)+"&select=certificate_number,status,issued_at,attempt_id");
   const rows=await r.json();if(!r.ok||!rows.length)return json({found:false});
   const a=await rest("yadino_student_attempts?id=eq."+rows[0].attempt_id+"&select=participant_id,exam_id");
   const ar=await a.json(), p=ar.length?await rest("yadino_participants?id=eq."+ar[0].participant_id+"&select=full_name"):null;
   const pr=p?await p.json():[];
   const e=ar.length?await rest("exams?id=eq."+ar[0].exam_id+"&select=course_name,title"):null;
   const erows=e?await e.json():[];
   return json({found:true,valid:rows[0].status==="valid",certificate_number:rows[0].certificate_number,student_name:pr[0]?.full_name,course_name:erows[0]?.course_name||erows[0]?.title,issued_at:rows[0].issued_at});
  }
  return json({error:"UNKNOWN_ACTION"},400);
 } catch { return json({error:"INTERNAL_ERROR"},500); }
});
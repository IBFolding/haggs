import {enabledLivingFilmBridge,importLivingFilmSource} from "../../../../server/living-film-import";

/** Return only whether this local developer instance opted in. No worker data, credentials or source paths. */
export async function GET(request:Request){
  const host=request.headers.get("host");
  const sameOrigin=request.headers.get("sec-fetch-site")==="same-origin";
  return Response.json({available:sameOrigin&&enabledLivingFilmBridge(host,host?`http://${host}`:null,process.env)},{headers:{"Cache-Control":"no-store"}});
}

export async function POST(request:Request){
  if(!enabledLivingFilmBridge(request.headers.get("host"),request.headers.get("origin"),process.env))
    return Response.json({ok:false,reason:"Direct import is only available in an explicitly enabled local Haggs instance. Use download and import instead."},{status:403});
  try{
    if(Number(request.headers.get("content-length"))>4096)throw new Error("Invalid import request.");
    const text=await request.text();if(text.length>4096)throw new Error("Invalid import request.");
    return Response.json({ok:true,...await importLivingFilmSource(JSON.parse(text),process.env.HAGGS_LOCAL_MEDIA)});
  }catch(error){return Response.json({ok:false,reason:error instanceof Error?error.message:"Could not confirm import."},{status:400});}
}

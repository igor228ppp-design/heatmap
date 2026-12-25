import {db} from "@/lib/server/store"
export const dynamic="force-dynamic"
export function GET(){db().prepare("SELECT 1").get();return Response.json({ok:true})}

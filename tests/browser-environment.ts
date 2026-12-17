import "dotenv/config";
import { marketplaceEnvironment } from "./marketplace-environment.ts";
import { repositoryMarket } from "./marketplace-apps.ts";
import { moduleIds } from "../packages/server/module-registry.ts";
import { demoAccounts } from "../scripts/oa-demo-accounts.ts";
import { seedInstallation } from "../scripts/oa-installation-seed.ts";
import { teamContext } from "../packages/server/team-context.ts";

/** Business fixtures are installed signed artifacts. No legacy business server or static identity bypass. */
export async function browserEnvironment(options:{seed?:boolean;services?:boolean}={}) {
  const env=await marketplaceEnvironment();
  let market:Awaited<ReturnType<typeof repositoryMarket>>|undefined;
  const team=process.env.OA_SEED_TEAM_ID || "10000000-0000-4000-8000-000000000001";
  try{
    market=await repositoryMarket(env,moduleIds);
    const dbs:Record<string,any>={platform:env.db};
    const current=()=>{try{return teamContext().teamId;}catch{return team;}};
    for(const module of moduleIds){
      dbs[module]=Object.fromEntries(["rows","one","run","transaction"].map(method=>[method,async(...args:any[])=>(await market!.database(module,current()) as any)[method](...args)]));
      dbs[module].pool={query:async(...args:any[])=>(await market!.database(module,current())).pool.query(...args as [any,any]),end:async()=>{}};
    }
    async function seedTeam(teamId:string){
      await demoAccounts(teamId);
      const login=await env.call("","/auth/login",{email:"admin@projectflow.local",password:process.env.DEMO_PASSWORD});const cookie=login.headers.get("set-cookie")!.split(";")[0];
      const users=await env.db.rows("SELECT u.id FROM users u JOIN team_memberships m ON m.user_id=u.id WHERE m.team_id=? ORDER BY u.email",[teamId]);
      for(const name of moduleIds){
        const existing=await env.db.one("SELECT * FROM app_installations WHERE team_id=? AND app_id=? AND state<>'removed'",[teamId,"sample."+name]);
        const installed=existing || await market!.install(teamId,cookie,name);
        if(!existing){
          for(const [j,user] of users.entries()){
            const role=j===0?"admin":name==="project"&&j===1?"manager":name==="finance"&&j===1?"admin":name==="finance"&&j===3?"accountant":name==="seals"&&j===1?"admin":name==="seals"&&j===4?"operator":name==="notices"&&j===4?"publisher":"member";
            await env.db.run("INSERT INTO team_module_grants(team_id,user_id,module_id,installation_id,role) VALUES(?,?,?,?,?) ON DUPLICATE KEY UPDATE role=VALUES(role)",[teamId,user.id,"sample."+name,installed.id,role]);
          }
          await seedInstallation(installed.runtime.id);
        }
      }
    }
    if(options.seed!==false)await seedTeam(team);
    async function request(input:string|URL,options:RequestInit={}) {
      const url=new URL(input),match=url.pathname.match(/^\/api\/([^/]+)\/v1\/teams\/([^/]+)(.*)$/);
      if(match && match[1]!=="platform")return market!.request(new Headers(options.headers).get("Cookie") || "",match[1],match[2],match[3]+url.search,options);
      return fetch(input,options);
    }
    return {base:env.base,web:env.web,dbs,market,seedTeam,request,install:market.install,env,stop:async()=>{await market!.close();await env.close();}};
  }catch(error){await market?.close();await env.close();throw error;}
}

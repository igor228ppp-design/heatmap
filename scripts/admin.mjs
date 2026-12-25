import {DatabaseSync} from "node:sqlite"
const db=new DatabaseSync(".deadheat/data.sqlite",{open:true})
const result=db.prepare("UPDATE members SET admin=? WHERE login=?").run(process.argv[3]==="remove"?0:1,process.argv[2]?.toLowerCase()||"")
if(!result.changes)throw Error("Сначала зарегистрируйте этот логин")
console.log("Роль обновлена")

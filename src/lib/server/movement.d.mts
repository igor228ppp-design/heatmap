import type {ParseSuccessResponse} from "../types"
export function movement(buffer:Buffer):Promise<Omit<ParseSuccessResponse,"ok">>

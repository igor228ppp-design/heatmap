declare module 'seek-bzip' {
 const bz:{decode(input:Buffer,output:{writeByte(byte:number):void}):void}
 export default bz
}

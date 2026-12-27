export class Encoder {
  constructor(version:number, level:number);
  addData(data:string):void;
  make():void;
  modules:boolean[][];
}

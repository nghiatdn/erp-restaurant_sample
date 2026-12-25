import json
s=open('src.js').read()
s=s.replace('/*DRINKS*/[]',json.dumps(json.load(open('drinks.json')),ensure_ascii=False)).replace("/*PAGE*/''",json.dumps(open('page.html').read(),ensure_ascii=False).replace('</','<\\/'))
open('worker.js','w').write(s);print(len(s))

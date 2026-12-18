using System;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
// All filenames are fixed and refer to disposable local copies.
internal static class WpsHost {
    [STAThread]
    static int Main(string[] args) {
        dynamic app=null,doc=null;
        bool own=false;
        bool? updateLinks=null;
        string stage="start";
        try {
            string mode=args[0];
            string src=Path.GetFullPath(mode=="convert" ? "source.doc":"source.docx");
            if(!File.Exists(src)) return 2;
            var type=Type.GetTypeFromProgID("KWPS.Application",true);
            app=Activator.CreateInstance(type);
            if(app.Visible || app.Documents.Count!=0) return 3;
            own=true;
            app.DisplayAlerts=0;
            app.AutomationSecurity=3;
            if((int)app.AutomationSecurity!=3) return 4;
            try {updateLinks=(bool)app.Options.UpdateLinksAtOpen;app.Options.UpdateLinksAtOpen=false;} catch {}
            stage="open";
            doc=app.Documents.Open(src,false,false,false);
            if(!String.Equals((string)doc.FullName,src,StringComparison.OrdinalIgnoreCase))return 5;
            if(mode=="convert" || mode=="replace"){
                if(mode=="replace"){
                    stage="replace";
                    string[] edits=File.ReadAllLines("replace.txt",Encoding.UTF8);
                    if(edits.Length!=2 || edits[0].Length==0)return 6;
                    if(doc.TrackRevisions || doc.Revisions.Count>0)return 7;
                    dynamic search=doc.Content.Find;
                    search.ClearFormatting();
                    search.Replacement.ClearFormatting();
                    bool ok=search.Execute(edits[0],true,false,false,false,false,true,0,false,edits[1],2);
                    if(!ok)return 8;
                }
                stage="save";
                doc.SaveAs(Path.GetFullPath("result.docx"),12);
            } else if (mode=="preview"){
                stage="export";
                doc.ExportAsFixedFormat(Path.GetFullPath("result.pdf"),17);
            } else return 9;
            return 0;
        }catch(Exception exc){
            Console.Error.WriteLine(stage+" "+exc.GetType().Name+" "+exc.HResult.ToString());
            return 10;
        }finally{
            if(doc!=null){try{doc.Close(0);}catch{}}
            if(own && app!=null){try{if(updateLinks.HasValue)app.Options.UpdateLinksAtOpen=updateLinks.Value;}catch{}try{if(app.Documents.Count==0 && !app.Visible)app.Quit(0);}catch{}}
        }
    }
}

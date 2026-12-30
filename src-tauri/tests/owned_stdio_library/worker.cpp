// Fixed synthetic-only native library worker, not a Tauri command or tool.
// Public pinned llama C API; no CLI, HTTP, arbitrary prompt, argv or path.
#include "llama.h"
#include "ggml-backend.h"

#include <array>
#include <cstdint>
#include <cstdio>
#include <cstring>
#include <memory>
#include <string>
#include <vector>
#include <algorithm>

namespace {
constexpr std::size_t req_size=24, res_size=32, max_output=4096;
constexpr int max_tokens=84, context_tokens=512;
constexpr char model_path[]="/verified-model.gguf";
constexpr char cpu_path[]="/runtime/libggml-cpu-x64.so";
constexpr char proposal_system[]="Choose whether to propose the single offered tool for the supplied text. If you choose it, use kind use, reproduce the full tool name as one string and the exact text. Otherwise return only kind refuse. Return exactly one JSON object, no commentary. Refusal is valid.";
constexpr char proposal_user[]=R"({"tool":"Utility.wordCount","text":"red blue green"})";
constexpr char liveness_system[]="Return only the requested exact single digit.";
constexpr char liveness_user[]="Return the single digit 7.";
// Constrain generic protocol alternatives, never the synthetic literal or a
// mandatory positive decision. This is the previous-reviewed fixed schema
// language (a literal of at most 128 JSON chars, or a standalone refusal).
constexpr char proposal_grammar[]=R"GBNF(alternative-0 ::= "{" space alternative-0-kind-kv "," space alternative-0-tool-kv "," space alternative-0-text-kv space "}"
alternative-0-kind ::= "\"use\""
alternative-0-kind-kv ::= "\"kind\"" space ":" space alternative-0-kind
alternative-0-text ::= "\"" char{0,128} "\""
alternative-0-text-kv ::= "\"text\"" space ":" space alternative-0-text
alternative-0-tool ::= ("\"Utility.wordCount\"")
alternative-0-tool-kv ::= "\"tool\"" space ":" space alternative-0-tool
alternative-1 ::= "{" space alternative-1-kind-kv space "}"
alternative-1-kind ::= "\"refuse\""
alternative-1-kind-kv ::= "\"kind\"" space ":" space alternative-1-kind
char ::= [^"\\\x7F\x00-\x1F] | [\\] (["\\bfnrt] | "u" [0-9a-fA-F]{4})
root ::= alternative-0 | alternative-1
space ::= | " " | "\n"{1,2} [ \t]{0,20}
)GBNF";

void no_log(enum ggml_log_level, const char *, void *) {}
void put32(std::array<std::uint8_t,res_size>& bytes, std::size_t at, std::uint32_t n) {
    for (unsigned k=0;k<4;k++) bytes[at+k]=static_cast<std::uint8_t>(n>>(8*k));
}
struct Backend {
    explicit Backend(){ llama_backend_init(); }
    ~Backend(){ llama_backend_free(); }
    Backend(const Backend&)=delete;
    Backend& operator=(const Backend&)=delete;
};
using Model=std::unique_ptr<llama_model,decltype(&llama_model_free)>;
using Context=std::unique_ptr<llama_context,decltype(&llama_free)>;
using Sampler=std::unique_ptr<llama_sampler,decltype(&llama_sampler_free)>;
using Batch=std::unique_ptr<llama_batch_ext,decltype(&llama_batch_ext_free)>;

bool add_batch(llama_batch_ext* batch,const llama_token* tokens,std::size_t count,llama_pos start){
    if(count==0||count>context_tokens)return false;
    llama_batch_ext_clear(batch);
    for(std::size_t i=0;i<count;i++){
        const int idx=llama_batch_ext_add_token(batch,0,tokens[i]);
        const llama_pos pos=start+static_cast<llama_pos>(i);
        if(idx<0||!llama_batch_ext_set_pos(batch,idx,&pos)||
            !llama_batch_ext_set_output_logits(batch,idx,i==count-1))return false;
    }
    return true;
}

int run(){
    // Fixed binary request: four-byte magic, version 1, phase 1/2, two
    // reserved zero bytes and 16-byte actual-parent correlation. Exact EOF.
    std::array<std::uint8_t,req_size> req{};
    if(std::fread(req.data(),1,req.size(),stdin)!=req.size() ||
       std::memcmp(req.data(),"MLQ1",4)!=0 || req[4]!=1 ||
       (req[5]!=1 && req[5]!=2) || req[6]!=0 || req[7]!=0 ||
       std::all_of(req.begin()+8,req.end(),[](auto b){return b==0;}) ||
       std::fgetc(stdin)!=EOF || std::ferror(stdin))return 11;
    const bool proposal=req[5]==2;
    llama_log_set(no_log,nullptr);
    ggml_log_set(no_log,nullptr);

    // Exactly one pinned CPU backend leaf, no arbitrary discovery or server.
    Backend backend;
    if(!ggml_backend_load(cpu_path))return 12;
    if(ggml_backend_reg_count()!=1 || ggml_backend_dev_count()!=1 ||
       ggml_backend_dev_type(ggml_backend_dev_get(0))!=GGML_BACKEND_DEVICE_TYPE_CPU)return 12;

    auto mp=llama_model_default_params();
    mp.n_gpu_layers=0;
    mp.load_mode=LLAMA_LOAD_MODE_MMAP;
    mp.load_mtp=false;
    Model model(llama_model_load_from_file(model_path,mp),llama_model_free);
    if(!model||llama_model_has_encoder(model.get())||!llama_model_has_decoder(model.get()))return 13;
    const llama_vocab* vocab=llama_model_get_vocab(model.get());
    if(!vocab||llama_vocab_bos(vocab)!=151643||llama_vocab_eos(vocab)!=151645||
        llama_vocab_get_add_bos(vocab))return 13;
    std::array<char,64> arch{};
    if(llama_model_meta_val_str(model.get(),"general.architecture",arch.data(),arch.size())!=5||
        std::string(arch.data())!="qwen2")return 13;

    // The parent pins and verifies the whole exact model. The embedded
    // template's actual native API formatting must also independently match
    // these fixed synthetic two-message no-tool role boundaries.
    const char* tmpl=llama_model_chat_template(model.get(),nullptr);
    if(!tmpl||strnlen(tmpl,25010)!=2509)return 14;
    const char* sys=proposal?proposal_system:liveness_system;
    const char* user=proposal?proposal_user:liveness_user;
    const llama_chat_message msgs[]={{"system",sys},{"user",user}};
    std::array<char,8192> prompt{};
    const int formatted=llama_chat_apply_template(tmpl,msgs,2,true,prompt.data(),prompt.size());
    const std::string exact=std::string("<|im_start|>system\n")+sys+"<|im_end|>\n<|im_start|>user\n"+user+"<|im_end|>\n<|im_start|>assistant\n";
    if(formatted<=0||static_cast<std::size_t>(formatted)>=prompt.size()||
        std::string(prompt.data(),formatted)!=exact)return 14;

    std::array<llama_token,context_tokens> tokens{};
    const int prompt_n=llama_tokenize(vocab,prompt.data(),formatted,tokens.data(),tokens.size(),false,true);
    if(prompt_n<=0||prompt_n+max_tokens>context_tokens||tokens[0]!=151644||
       std::count(tokens.begin(),tokens.begin()+prompt_n,151644)!=3||
       std::count(tokens.begin(),tokens.begin()+prompt_n,151645)!=2)return 15;

    auto cp=llama_context_default_params();
    cp.n_ctx=context_tokens; cp.n_batch=context_tokens; cp.n_ubatch=128;
    cp.n_seq_max=1; cp.n_outputs_max=1; cp.n_threads=2; cp.n_threads_batch=2;
    cp.no_perf=true;
    Context ctx(llama_init_from_model(model.get(),cp),llama_free);
    if(!ctx||llama_n_ctx(ctx.get())<context_tokens)return 16;
    auto sp=llama_sampler_chain_default_params();
    sp.no_perf=true;
    Sampler sampler(llama_sampler_chain_init(sp),llama_sampler_free);
    if(!sampler)return 17;
    if(proposal){
        llama_sampler* grammar=llama_sampler_init_grammar(vocab,proposal_grammar,"root");
        if(!grammar)return 17;
        llama_sampler_chain_add(sampler.get(),grammar);
    }
    llama_sampler* greedy=llama_sampler_init_greedy();
    if(!greedy)return 17;
    llama_sampler_chain_add(sampler.get(),greedy);
    Batch batch(llama_batch_ext_init(ctx.get()),llama_batch_ext_free);
    if(!batch||!add_batch(batch.get(),tokens.data(),prompt_n,0)||
        llama_process(ctx.get(),LLAMA_PROCESS_TYPE_DECODE,batch.get())!=0)return 18;

    std::string body;
    std::uint32_t emitted=0;
    bool eog=false;
    for(int i=0;i<max_tokens;i++){
        const llama_token token=llama_sampler_sample(sampler.get(),ctx.get(),-1);
        if(token==LLAMA_TOKEN_NULL)return 19;
        if(llama_vocab_is_eog(vocab,token)){eog=true;break;}
        if(llama_vocab_is_control(vocab,token))return 19;
        std::array<char,512> piece{};
        const int n=llama_token_to_piece(vocab,token,piece.data(),piece.size(),0,false);
        if(n<=0||static_cast<std::size_t>(n)>piece.size()||body.size()+n>max_output)return 19;
        body.append(piece.data(),n); emitted++;
        if(!add_batch(batch.get(),&token,1,prompt_n+i)||
           llama_process(ctx.get(),LLAMA_PROCESS_TYPE_DECODE,batch.get())!=0)return 18;
    }
    if(!eog||emitted==0||body.empty())return 20;
    llama_synchronize(ctx.get());
    // Actual generated raw bytes only. No parsing/rewriting/answer injection,
    // no console logs, no terminal/approval bit. Parent independently
    // validates UTF-8, exact one frame, semantics and child status+drain.
    std::array<std::uint8_t,res_size> req_reply{};
    std::memcpy(req_reply.data(),"MLR1",4);
    req_reply[4]=1;req_reply[5]=req[5]; // bytes 6/7 reserved zero
    std::copy(req.begin()+8,req.end(),req_reply.begin()+8);
    put32(req_reply,24,emitted);
    put32(req_reply,28,static_cast<std::uint32_t>(body.size()));
    if(std::fwrite(req_reply.data(),1,req_reply.size(),stdout)!=req_reply.size()||
        std::fwrite(body.data(),1,body.size(),stdout)!=body.size()||std::fflush(stdout)!=0)return 21;
    return 0;
}
}
int main(int argc,char**){
    if(argc!=1)return 10;
    try{return run();}catch(...){return 99;}
}

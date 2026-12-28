# Code Review — Análise Técnica, Funcional e de Regras de Negócio

Realize um Code Review completo da branch atual, comparando suas alterações com a branch base (`main` ou `develop`).

O objetivo é identificar problemas técnicos, funcionais, regressões, violações de regras de negócio e inconsistências entre funcionalidades existentes e novas implementações.

A análise deve considerar não apenas se o código funciona isoladamente, mas também se ele respeita o comportamento esperado e as regras previamente estabelecidas no sistema.

## 1. Classificação dos problemas

Classifique os problemas encontrados nas seguintes categorias:

- **BAIXO:** Problemas menores que não comprometem diretamente o funcionamento do sistema, mas podem gerar inconsistências ou dificuldades futuras.
- **MÉDIO:** Problemas que podem causar comportamentos inesperados em cenários específicos, ignorar regras secundárias ou produzir resultados incorretos em determinadas condições.
- **ALTO:** Problemas que comprometem funcionalidades importantes, ignoram regras de negócio relevantes, causam inconsistências de dados ou prejudicam integrações.
- **GRAVE:** Problemas críticos que podem comprometer a integridade dos dados, causar perdas significativas, indisponibilidade, exposição de informações ou falhas generalizadas.
- **BUG/FALHA:** Identificação de um comportamento incorreto em relação ao resultado esperado. Pode coexistir com qualquer nível de severidade.

Exemplo: `BUG/FALHA — ALTO`.

## 2. Auditoria de regras de negócio existentes

Esta etapa é obrigatória.

Antes de avaliar a implementação, investigue o comportamento existente no sistema e identifique as regras de negócio relacionadas às funcionalidades modificadas.

Verifique:

- Regras de cálculo, seleção e atualização de preços.
- Regras de seleção de produtos e variantes.
- Regras de sincronização de estoque.
- Regras de criação, atualização e exclusão de registros.
- Regras de correspondência entre sistemas e identificadores externos.
- Regras de validação e transformação de dados.
- Regras de precedência entre fontes de dados.
- Regras específicas por tenant, cliente ou integração.
- Regras de fallback quando uma informação não está disponível.
- Regras de status e transições de estados.
- Regras de filtros e condições que determinam quais registros devem ser processados.

Não presuma que as regras estão documentadas. Investigue sua implementação em serviços, entidades, repositories, consumers, handlers, configurações, jobs e demais partes relacionadas do sistema.

### Verificação de preservação das regras

Para cada regra identificada como relevante:

1. Identifique onde ela está implementada atualmente.
2. Entenda em quais condições ela deve ser executada.
3. Verifique se a nova implementação continua aplicando essa regra.
4. Verifique se alguma condição, filtro ou transformação deixou de ser executada.
5. Verifique se a regra foi aplicada em todos os fluxos afetados.
6. Identifique se a alteração introduziu comportamentos diferentes dos já estabelecidos.
7. Verifique se existem regras conflitantes ou sobrepostas.

Não basta encontrar a regra em algum lugar do código. É necessário verificar se ela realmente é executada no fluxo analisado.

## 3. Auditoria de integrações

Quando a alteração envolver integrações entre sistemas, realize uma análise específica do fluxo de dados.

Verifique:

- Se todos os campos necessários estão sendo enviados à nova integração.
- Se campos existentes deixaram de ser mapeados.
- Se regras de transformação foram preservadas.
- Se valores são corretamente convertidos entre os formatos dos sistemas.
- Se os filtros utilizados na integração continuam corretos.
- Se registros que deveriam ser sincronizados estão sendo ignorados.
- Se registros que não deveriam ser sincronizados estão sendo enviados.
- Se existem diferenças de comportamento entre a integração antiga e a nova.
- Se os identificadores utilizados para relacionar registros estão corretos.
- Se a implementação respeita a origem dos dados e sua prioridade.
- Se os tratamentos de erros e reprocessamentos continuam funcionando.

### Exemplo: integração de preços

Considere que o sistema possui regras preexistentes para selecionar o preço que deve ser enviado a uma integração.

Investigue:

- Se todas as categorias de preço existentes continuam sendo consideradas.
- Se a regra de prioridade entre diferentes fontes de preço foi preservada.
- Se descontos e preços promocionais continuam sendo aplicados.
- Se regras de preço específicas por tenant continuam funcionando.
- Se preços ausentes, zerados ou inválidos recebem o tratamento esperado.
- Se arredondamentos e conversões numéricas foram preservados.
- Se os campos de preço são corretamente mapeados para a nova integração.
- Se o preço correto é enviado tanto na criação quanto na atualização.
- Se alguma condição faz com que determinados preços não sejam sincronizados.

Esse mesmo nível de análise deve ser aplicado a estoque, produtos, variantes, custom fields e demais dados envolvidos.

## 4. Análise de regressões

Investigue se as alterações podem quebrar comportamentos que já funcionavam anteriormente.

Verifique especialmente:

- Alterações em métodos compartilhados por diferentes integrações.
- Mudanças em filtros e condições de consultas.
- Remoção ou alteração de propriedades existentes.
- Mudanças em contratos de APIs.
- Alterações em entidades e estruturas de dados.
- Mudanças em eventos, filas e consumers.
- Modificações em regras utilizadas por múltiplos tenants.
- Alterações que afetam operações de criação, atualização e exclusão.

Considere também cenários em que a implementação funciona para um tenant, mas falha para outro devido a configurações ou regras diferentes.

## 5. Análise técnica

Investigue também:

- Condições de corrida e concorrência.
- Problemas assíncronos.
- Tratamento inadequado de exceções.
- Falhas em transações e operações de banco de dados.
- Problemas de performance e escalabilidade.
- Vazamento ou exposição de informações.
- Problemas de segurança.
- Possibilidade de duplicação de registros ou processamento.
- Falhas de idempotência.
- Problemas de paginação e processamento em lote.
- Inconsistências em operações de retry.

## 6. Validação baseada em evidências

Todo apontamento deve ser sustentado por evidências encontradas no código.

Para cada problema:

- Identifique a implementação responsável.
- Compare o comportamento anterior com o atual, quando aplicável.
- Identifique a regra de negócio afetada.
- Explique em qual cenário o problema acontece.
- Não considere uma regra ausente apenas porque ela não aparece no arquivo modificado. Investigue o fluxo completo.
- Não presuma que uma funcionalidade está correta apenas porque existem testes.
- Não invente regras de negócio que não possam ser comprovadas pelo código, testes ou documentação.

Se não houver informações suficientes para confirmar uma violação de regra, não a classifique como problema confirmado. Identifique-a como uma questão não verificável, somente se for relevante.

## 7. Formato obrigatório da resposta

Organize os resultados por severidade, seguindo esta ordem:

### GRAVE
- **Problema:** Descrição objetiva.
- **Impacto:** Consequência prática.
- **Regra afetada:** Regra de negócio ou comportamento comprometido, quando aplicável.

### ALTO
- **Problema:** Descrição objetiva.
- **Impacto:** Consequência prática.
- **Regra afetada:** Regra de negócio ou comportamento comprometido, quando aplicável.

### MÉDIO
- **Problema:** Descrição objetiva.
- **Impacto:** Consequência prática.
- **Regra afetada:** Regra de negócio ou comportamento comprometido, quando aplicável.

### BAIXO
- **Problema:** Descrição objetiva.
- **Impacto:** Consequência prática.
- **Regra afetada:** Regra de negócio ou comportamento comprometido, quando aplicável.

### BUG/FALHA
- **Problema:** Descrição do comportamento incorreto.
- **Impacto:** Consequência prática.
- **Severidade:** Grave, Alto, Médio ou Baixo.

Um mesmo problema não deve ser repetido em várias categorias. BUG/FALHA deve ser identificado como característica adicional do problema, e não como um apontamento duplicado.

## 8. Restrições

- Não invente problemas ou regras de negócio.
- Não apresente elogios ou comentários positivos.
- Não faça sugestões genéricas de melhoria.
- Não reporte preferências pessoais de implementação.
- Não reporte problemas hipotéticos sem evidências.
- Não duplique apontamentos.
- Não considere uma regra preservada apenas porque sua implementação continua existindo: confirme sua execução no fluxo.
- Não considere uma integração correta apenas porque a chamada à API está funcionando.
- Não ignore comportamentos diferentes entre tenants.
- Não assuma que os dados enviados estão corretos apenas porque passaram pelas validações técnicas.
- Não faça alterações no código durante o review.

## 9. Resultado esperado

O resultado deve ser uma auditoria objetiva dos problemas encontrados, com foco em:

1. Erros técnicos.
2. Bugs funcionais.
3. Violações de regras de negócio.
4. Regras existentes que deixaram de ser aplicadas.
5. Campos ou informações que deixaram de ser transmitidos entre integrações.
6. Regressões em funcionalidades existentes.
7. Inconsistências de dados.

Priorize problemas que possam causar resultados incorretos em produção, mesmo que o código compile, os testes existentes passem e as chamadas às integrações sejam executadas sem erros.

Se nenhuma inconsistência for identificada, informe explicitamente que nenhum problema foi encontrado. Não crie apontamentos apenas para preencher categorias.
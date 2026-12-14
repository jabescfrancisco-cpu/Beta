// Referências de método e de dados, no mesmo formato da base de estudos (ver estudos.js), para o relatório.
// Só se indica o DOI quando foi confirmado.

const A = (autores, ano, titulo, revista, volume, numero, paginas, doi) => ({ autores, ano, titulo, tipo: 'artigo', revista, volume, numero, paginas, doi });
const L = (autores, ano, titulo, editora, extra = {}) => ({ autores, ano, titulo, tipo: 'livro', editora, ...extra });

export const METODOS = {
  student: A(['Student'], 1908, 'The probable error of a mean', 'Biometrika', '6', '1', '1–25', '10.1093/biomet/6.1.1'),
  welch: A(['Welch, B. L.'], 1947, "The generalization of 'Student's' problem when several different population variances are involved", 'Biometrika', '34', '1–2', '28–35', '10.1093/biomet/34.1-2.28'),
  mannwhitney: A(['Mann, H. B.', 'Whitney, D. R.'], 1947, 'On a test of whether one of two random variables is stochastically larger than the other', 'The Annals of Mathematical Statistics', '18', '1', '50–60', '10.1214/aoms/1177730491'),
  wilcoxon: A(['Wilcoxon, F.'], 1945, 'Individual comparisons by ranking methods', 'Biometrics Bulletin', '1', '6', '80–83', '10.2307/3001968'),
  brownforsythe: A(['Brown, M. B.', 'Forsythe, A. B.'], 1974, 'Robust tests for the equality of variances', 'Journal of the American Statistical Association', '69', '346', '364–367', '10.1080/01621459.1974.10482955'),
  kruskal: A(['Kruskal, W. H.', 'Wallis, W. A.'], 1952, 'Use of ranks in one-criterion variance analysis', 'Journal of the American Statistical Association', '47', '260', '583–621', '10.1080/01621459.1952.10483441'),
  tukeyhsd: A(['Tukey, J. W.'], 1949, 'Comparing individual means in the analysis of variance', 'Biometrics', '5', '2', '99–114', '10.2307/3001913'),
  cohen: L(['Cohen, J.'], 1988, 'Statistical power analysis for the behavioral sciences', 'Lawrence Erlbaum Associates', { edicao: '2.ª ed.' }),
  pearson: A(['Pearson, K.'], 1900, 'On the criterion that a given system of deviations from the probable in the case of a correlated system of variables is such that it can be reasonably supposed to have arisen from random sampling', 'The London, Edinburgh, and Dublin Philosophical Magazine and Journal of Science', '50', '302', '157–175', '10.1080/14786440009463897'),
  cramer: L(['Cramér, H.'], 1946, 'Mathematical methods of statistics', 'Princeton University Press'),
  shapiro: A(['Shapiro, S. S.', 'Wilk, M. B.'], 1965, 'An analysis of variance test for normality (complete samples)', 'Biometrika', '52', '3–4', '591–611', '10.1093/biomet/52.3-4.591'),
  jarquebera: A(['Jarque, C. M.', 'Bera, A. K.'], 1980, 'Efficient tests for normality, homoscedasticity and serial independence of regression residuals', 'Economics Letters', '6', '3', '255–259', '10.1016/0165-1765(80)90024-5'),
  dagostino: A(["D'Agostino, R.", 'Pearson, E. S.'], 1973, 'Tests for departure from normality: Empirical results for the distributions of b2 and √b1', 'Biometrika', '60', '3', '613–622', '10.1093/biomet/60.3.613'),
  lilliefors: A(['Lilliefors, H. W.'], 1967, 'On the Kolmogorov-Smirnov test for normality with mean and variance unknown', 'Journal of the American Statistical Association', '62', '318', '399–402'),
  anderson: A(['Anderson, T. W.', 'Darling, D. A.'], 1952, 'Asymptotic theory of certain "goodness of fit" criteria based on stochastic processes', 'The Annals of Mathematical Statistics', '23', '2', '193–212', '10.1214/aoms/1177729437'),
  tukeyeda: L(['Tukey, J. W.'], 1977, 'Exploratory data analysis', 'Addison-Wesley'),
  spearman: A(['Spearman, C.'], 1904, 'The proof and measurement of association between two things', 'The American Journal of Psychology', '15', '1', '72–101', '10.2307/1412159'),
  kendall: A(['Kendall, M. G.'], 1938, 'A new measure of rank correlation', 'Biometrika', '30', '1–2', '81–93', '10.1093/biomet/30.1-2.81'),
  white: A(['White, H.'], 1980, 'A heteroskedasticity-consistent covariance matrix estimator and a direct test for heteroskedasticity', 'Econometrica', '48', '4', '817–838', '10.2307/1912934'),
  cameronmiller: A(['Cameron, A. C.', 'Miller, D. L.'], 2015, 'A practitioner’s guide to cluster-robust inference', 'Journal of Human Resources', '50', '2', '317–372', '10.3368/jhr.50.2.317'),
  neweywest: A(['Newey, W. K.', 'West, K. D.'], 1987, 'A simple, positive semi-definite, heteroskedasticity and autocorrelation consistent covariance matrix', 'Econometrica', '55', '3', '703–708', '10.2307/1913610'),
  breuschpagan: A(['Breusch, T. S.', 'Pagan, A. R.'], 1979, 'A simple test for heteroscedasticity and random coefficient variation', 'Econometrica', '47', '5', '1287–1294', '10.2307/1911963'),
  breusch: A(['Breusch, T. S.'], 1978, 'Testing for autocorrelation in dynamic linear models', 'Australian Economic Papers', '17', '31', '334–355', '10.1111/j.1467-8454.1978.tb00635.x'),
  godfrey: A(['Godfrey, L. G.'], 1978, 'Testing against general autoregressive and moving average error models when the regressors include lagged dependent variables', 'Econometrica', '46', '6', '1293–1301', '10.2307/1913829'),
  durbinwatson: A(['Durbin, J.', 'Watson, G. S.'], 1950, 'Testing for serial correlation in least squares regression: I', 'Biometrika', '37', '3–4', '409–428', '10.1093/biomet/37.3-4.409'),
  ramsey: A(['Ramsey, J. B.'], 1969, 'Tests for specification errors in classical linear least-squares regression analysis', 'Journal of the Royal Statistical Society: Series B (Methodological)', '31', '2', '350–371', '10.1111/j.2517-6161.1969.tb00796.x'),
  belsley: L(['Belsley, D. A.', 'Kuh, E.', 'Welsch, R. E.'], 1980, 'Regression diagnostics: Identifying influential data and sources of collinearity', 'Wiley', { doi: '10.1002/0471725153' }),
  cook: A(['Cook, R. D.'], 1977, 'Detection of influential observation in linear regression', 'Technometrics', '19', '1', '15–18', '10.1080/00401706.1977.10489493'),
  englegranger: A(['Engle, R. F.', 'Granger, C. W. J.'], 1987, 'Co-integration and error correction: Representation, estimation, and testing', 'Econometrica', '55', '2', '251–276', '10.2307/1913236'),
  grangernewbold: A(['Granger, C. W. J.', 'Newbold, P.'], 1974, 'Spurious regressions in econometrics', 'Journal of Econometrics', '2', '2', '111–120', '10.1016/0304-4076(74)90034-7'),
  plobergerkramer: A(['Ploberger, W.', 'Krämer, W.'], 1992, 'The CUSUM test with OLS residuals', 'Econometrica', '60', '2', '271–285', '10.2307/2951597'),
  chow: A(['Chow, G. C.'], 1960, 'Tests of equality between sets of coefficients in two linear regressions', 'Econometrica', '28', '3', '591–605', '10.2307/1910133'),
  dickeyfuller: A(['Dickey, D. A.', 'Fuller, W. A.'], 1979, 'Distribution of the estimators for autoregressive time series with a unit root', 'Journal of the American Statistical Association', '74', '366a', '427–431', '10.1080/01621459.1979.10482531'),
  kpss: A(['Kwiatkowski, D.', 'Phillips, P. C. B.', 'Schmidt, P.', 'Shin, Y.'], 1992, 'Testing the null hypothesis of stationarity against the alternative of a unit root', 'Journal of Econometrics', '54', '1–3', '159–178', '10.1016/0304-4076(92)90104-Y'),
  zivotandrews: A(['Zivot, E.', 'Andrews, D. W. K.'], 1992, 'Further evidence on the great crash, the oil-price shock, and the unit-root hypothesis', 'Journal of Business & Economic Statistics', '10', '3', '251–270', '10.1080/07350015.1992.10509904'),
  boxjenkins: L(['Box, G. E. P.', 'Jenkins, G. M.'], 1970, 'Time series analysis: Forecasting and control', 'Holden-Day'),
  akaike: A(['Akaike, H.'], 1974, 'A new look at the statistical model identification', 'IEEE Transactions on Automatic Control', '19', '6', '716–723', '10.1109/TAC.1974.1100705'),
  schwarz: A(['Schwarz, G.'], 1978, 'Estimating the dimension of a model', 'The Annals of Statistics', '6', '2', '461–464', '10.1214/aos/1176344136'),
  ljungbox: A(['Ljung, G. M.', 'Box, G. E. P.'], 1978, 'On a measure of lack of fit in time series models', 'Biometrika', '65', '2', '297–303', '10.1093/biomet/65.2.297'),
  sims: A(['Sims, C. A.'], 1980, 'Macroeconomics and reality', 'Econometrica', '48', '1', '1–48', '10.2307/1912017'),
  granger: A(['Granger, C. W. J.'], 1969, 'Investigating causal relations by econometric models and cross-spectral methods', 'Econometrica', '37', '3', '424–438', '10.2307/1912791'),
  lutkepohl: L(['Lütkepohl, H.'], 2005, 'New introduction to multiple time series analysis', 'Springer', { doi: '10.1007/978-3-540-27752-1' }),
  hodrickprescott: A(['Hodrick, R. J.', 'Prescott, E. C.'], 1997, 'Postwar U.S. business cycles: An empirical investigation', 'Journal of Money, Credit and Banking', '29', '1', '1–16', '10.2307/2953682'),
};

// Métodos usados num resultado: frases nominais com artigo, para a secção de métodos do relatório
// («A regressão recorre ao método…, aos testes…»), e as referências de cada uma.
export const SUJEITO = {
  descrever: 'A estatística descritiva recorre', inferencia: 'Os testes de hipóteses recorrem', raiz: 'A análise da estacionaridade recorre',
  mqo: 'A regressão recorre', arima: 'A modelação univariada recorre', var: 'A modelação multivariada recorre',
};

export function metodosDoResultado(r) {
  const e = r.especificacao || {};
  const f = r.factos || {};
  const usa = [];
  if (r.tipo === 'descrever') {
    usa.push(['a regra de Tukey para identificar valores atípicos', ['tukeyeda']],
      ['os testes de normalidade de Shapiro-Wilk e de Jarque-Bera', ['shapiro', 'jarquebera']]);
    if ((e.variaveis || []).length > 1) usa.push(['as correlações de Pearson, de Spearman e de Kendall', ['spearman', 'kendall']]);
  } else if (r.tipo === 'inferencia') {
    const t = e.teste;
    if (t === 'media') usa.push(['o teste t de Student para uma amostra e o teste de Wilcoxon', ['student', 'wilcoxon']], ['o d de Cohen como medida da dimensão do efeito', ['cohen']]);
    if (t === 'periodos' || t === 'duas_variaveis') {
      usa.push(e.emparelhado ? ['o teste t para amostras emparelhadas e o teste de Wilcoxon', ['student', 'wilcoxon']]
        : ['os testes t de Welch e de Student, o teste de Mann-Whitney e o teste de Levene na versão de Brown e Forsythe', ['welch', 'student', 'mannwhitney', 'brownforsythe']]);
      usa.push(['o d de Cohen como medida da dimensão do efeito', ['cohen']]);
    }
    if (t === 'anova') usa.push(['a análise da variância, a ANOVA de Welch, o teste de Kruskal-Wallis e as comparações múltiplas de Tukey', ['welch', 'kruskal', 'tukeyhsd', 'brownforsythe']]);
    if (t === 'correlacao') usa.push(['as correlações de Pearson, de Spearman e de Kendall', ['spearman', 'kendall']]);
    if (t === 'normalidade') usa.push(['os testes de normalidade de Shapiro-Wilk, Jarque-Bera, D’Agostino e Pearson, Lilliefors e Anderson-Darling', ['shapiro', 'jarquebera', 'dagostino', 'lilliefors', 'anderson']]);
    if (t === 'quiquadrado') usa.push(['o teste do qui-quadrado de independência, com o V de Cramér', ['pearson', 'cramer']]);
  } else if (r.tipo === 'mqo') {
    usa.push([e.erros === 'HAC' ? 'o método dos mínimos quadrados ordinários, com erros-padrão HAC de Newey e West'
      : e.erros === 'HC1' ? 'o método dos mínimos quadrados ordinários, com erros-padrão robustos de White'
        : e.erros === 'cluster' ? 'o método dos mínimos quadrados ordinários, com erros-padrão agrupados por unidade' : 'o método dos mínimos quadrados ordinários',
    e.erros === 'HAC' ? ['neweywest'] : e.erros === 'HC1' ? ['white'] : e.erros === 'cluster' ? ['cameronmiller'] : []]);
    const temporal = f.bg !== undefined || f['diag.durbin_watson'] !== undefined;
    usa.push(temporal
      ? ['os testes de diagnóstico de Breusch-Pagan, Breusch-Godfrey, Durbin-Watson, Jarque-Bera e RESET de Ramsey', ['breuschpagan', 'breusch', 'godfrey', 'durbinwatson', 'jarquebera', 'ramsey']]
      : ['os testes de diagnóstico de Breusch-Pagan, Jarque-Bera e RESET de Ramsey', ['breuschpagan', 'jarquebera', 'ramsey']],
    ['a distância de Cook, para as observações influentes, e os factores de inflação da variância, para a colinearidade', ['cook', 'belsley']]);
    if (f.coint_p !== undefined) usa.push(['o teste de cointegração de Engle e Granger, para afastar o risco de regressão espúria', ['englegranger', 'grangernewbold']]);
    if (f.cusum_p !== undefined) usa.push(['o teste CUSUM de estabilidade dos coeficientes', ['plobergerkramer']]);
    if (f.chow_p !== undefined) usa.push(['o teste de Chow de quebra estrutural', ['chow']]);
  } else if (r.tipo === 'raiz') {
    usa.push(['os testes de raiz unitária ADF e KPSS', ['dickeyfuller', 'kpss']]);
    if (f.za_p !== undefined) usa.push(['o teste de Zivot e Andrews, que admite uma quebra estrutural', ['zivotandrews']]);
  } else if (r.tipo === 'arima') {
    usa.push(['um modelo ARIMA, com a ordem escolhida pelo critério de informação de Akaike', ['boxjenkins', 'akaike']],
      ['o teste de Ljung-Box para a autocorrelação dos resíduos', ['ljungbox']]);
  } else if (r.tipo === 'var') {
    usa.push(['um modelo VAR, com os desfasamentos escolhidos por critérios de informação', ['sims', 'lutkepohl', 'akaike', 'schwarz']],
      ['a causalidade de Granger, as funções impulso-resposta e a decomposição da variância', ['granger']]);
  }
  return usa;
}

// «a» + artigo: à, ao, às, aos, a um, a uma.
export function aArtigo(frase) {
  const m = /^(a|o|as|os|um|uma)\s/.exec(frase);
  if (!m) return `a ${frase}`;
  const c = { a: 'à', o: 'ao', as: 'às', os: 'aos', um: 'a um', uma: 'a uma' }[m[1]];
  return `${c} ${frase.slice(m[0].length)}`;
}

// Referências dos dados de cada conjunto do catálogo.
const D = (autores, ano, titulo, descricao, extra = {}) => ({ autores, ano, titulo, tipo: 'dados', descricao, ...extra });
const INE = D(['Instituto Nacional de Estatística de Angola'], null, 'Contas nacionais, quadros 1 a 8', 'Conjunto de dados não publicado, cedido à Data Kapital');
const QUADROS = 'Quadros estatísticos em folha de cálculo';
const INE_ = (titulo) => D(['Instituto Nacional de Estatística de Angola'], null, titulo, QUADROS);
const BNA_ = (titulo) => D(['Banco Nacional de Angola'], null, titulo, QUADROS);
const EIA_BRENT = D(['U.S. Energy Information Administration'], null, 'Europe Brent spot price FOB', 'Série mensal, obtida através de github.com/datasets/oil-prices', { obtido: 'Obtido em Dezembro de 2026.' });
const IPCN = INE_('Índice de preços no consumidor nacional: variação mensal, acumulada e homóloga por província');
const PIB_PROV = INE_('Produto interno bruto por província, 2015–2025');
const RGPH = INE_('Recenseamento Geral da População e Habitação 2024: quadros anexos dos resultados definitivos');
const RGPH_S = INE_('Recenseamento Geral da População e Habitação 2024: quadros anexos do relatório síntese');
export const DADOS = {
  'angola-pib-anual': [INE], 'angola-pib-trimestral': [INE, D(['U.S. Energy Information Administration'], null, 'Europe Brent spot price FOB', 'Série mensal, obtida através de github.com/datasets/oil-prices', { obtido: 'Obtido em Dezembro de 2026.' })],
  'angola-crescimento-actividade': [INE], 'angola-estrutura-pib': [INE], 'angola-crescimento-trimestral': [INE],
  'angola-indicadores': [
    D(['Banco Mundial'], null, 'World development indicators', 'Conjunto de dados', { obtido: 'Obtido em Dezembro de 2026.', url: 'https://databank.worldbank.org/source/world-development-indicators' }),
    D(['Fundo Monetário Internacional'], null, 'Regional economic outlook: Sub-Saharan Africa', 'Séries de Angola, obtidas através do FRED, Federal Reserve Bank of St. Louis', { obtido: 'Obtido em Dezembro de 2026.', url: 'https://fred.stlouisfed.org/' }),
    { autores: ['Feenstra, R. C.', 'Inklaar, R.', 'Timmer, M. P.'], ano: 2015, titulo: 'The next generation of the Penn World Table', tipo: 'artigo', revista: 'American Economic Review', volume: '105', numero: '10', paginas: '3150–3182', doi: '10.1257/aer.20130954' },
    D(['U.S. Energy Information Administration'], null, 'Europe Brent spot price FOB', 'Série anual, obtida através de github.com/datasets/oil-prices', { obtido: 'Obtido em Dezembro de 2026.' }),
    D(['Our World in Data'], null, 'Energy dataset', 'Conjunto de dados; fontes: Energy Institute e Ember', { obtido: 'Obtido em Dezembro de 2026.', url: 'https://github.com/owid/energy-data' }),
  ],
  'petroleo-mensal': [D(['U.S. Energy Information Administration'], null, 'Europe Brent spot price FOB e Cushing, OK WTI spot price FOB', 'Séries mensais, obtidas através de github.com/datasets/oil-prices', { obtido: 'Obtido em Dezembro de 2026.' })],
  'banca-angola': [D(['Deloitte Angola'], '2010–2026', 'Banca em análise', 'Relatórios anuais, edições de 2010 a 2018 e de 2020 a 2026; compilação Data Kapital')],
  'macro-eua': [D(['Federal Reserve Bank of St. Louis'], null, 'Federal Reserve Economic Data (FRED)', 'Base de dados', { url: 'https://fred.stlouisfed.org/' }),
    D(['U.S. Bureau of Labor Statistics'], null, 'Séries de preços e de emprego dos Estados Unidos', 'Conjunto de dados compilado no «macrodata»')],
  'ine-pib-trimestral-real': [INE_('Contas nacionais trimestrais')],
  'ine-contas-anuais-despesa': [INE_('Contas nacionais anuais')], 'ine-contribuicoes-actividade': [INE_('Contas nacionais anuais')],
  'ine-ipc-provincias': [IPCN], 'ine-ipc-luanda-longo': [IPCN],
  'ine-pib-provincias-painel': [PIB_PROV], 'ine-pib-provincias-2025': [PIB_PROV],
  'ine-censo-2024-provincias': [RGPH], 'ine-censo-2024-municipios': [RGPH_S],
  'bna-sintese-monetaria': [BNA_('Síntese monetária')], 'bna-agregados-monetarios': [BNA_('Agregados monetários')],
  'bna-base-monetaria': [BNA_('Base monetária')], 'bna-sintese-bna': [BNA_('Síntese do Banco Nacional de Angola')],
  'bna-taxas-juro': [BNA_('Taxas de juro do banco central')], 'bna-reservas-internacionais': [BNA_('Reservas internacionais')],
  'bna-sintese-financeira': [BNA_('Síntese financeira')],
  'bna-credito-sectores-rev1': [BNA_('Crédito por sectores de actividade')], 'bna-credito-sectores-rev2': [BNA_('Crédito por sectores de actividade')],
  'bna-compra-divisas': [BNA_('Compra de divisas pelos bancos comerciais')],
  'bna-indicadores-externos': [BNA_('Principais indicadores externos, 1990–2026')],
  'bna-investimento-directo': [BNA_('Investimento directo estrangeiro por sector, 2005–2026')],
  'bna-exportacoes-petroleo-destino': [BNA_('Destino das exportações de petróleo bruto, 1998–2026')],
  'bna-divida-externa': [BNA_('Dívida externa bruta total, 2012–2026')],
  'angola-painel-monetario-mensal': [IPCN, BNA_('Agregados monetários'), BNA_('Base monetária'), BNA_('Síntese monetária'),
    BNA_('Reservas internacionais'), BNA_('Taxas de juro do banco central'), EIA_BRENT],
  longley: [A(['Longley, J. W.'], 1967, 'An appraisal of least squares programs for the electronic computer from the point of view of the user', 'Journal of the American Statistical Association', '62', '319', '819–841'),
    D(['National Institute of Standards and Technology'], null, 'StRD: Longley', 'Conjunto de dados de referência', { url: 'https://www.itl.nist.gov/div898/strd/lls/data/Longley.shtml' })],
};

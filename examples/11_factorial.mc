// 单步进入 fact，观察每一层独立的 n
int fact(int n) {
    if (n <= 1) return 1;
    int partial = fact(n - 1);
    return n * partial;
}

int main() {
    int answer = fact(5);
    print(answer);
    return answer;
}

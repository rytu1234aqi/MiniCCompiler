// 在 sum += i 这一行设置条件断点
// i == 50 && sum > 1000
int twice(int x) {
    int result = x * 2;
    return result;
}

int main() {
    int sum = 0;
    int i = 1;
    while (i <= 100) {
        sum += i;
        i++;
    }
    int answer = twice(sum);
    print(answer);
    return answer;
}
